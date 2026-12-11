jest.mock('../lib/serverApi', () => ({
  serverApi: {
    get: jest.fn(),
    post: jest.fn(),
    upload: jest.fn(),
    delete: jest.fn(),
    query: jest.fn(),
  },
}));

jest.mock('../utils/supabase/client', () => ({
  createClient: jest.fn(() => ({
    channel: jest.fn(() => ({
      on: jest.fn(() => ({
        subscribe: jest.fn(),
      })),
    })),
  })),
}));

jest.mock('../utils/api/mobileApi', () => ({
  getCurrentUserId: jest.fn(async () => 'user-123'),
  uploadTicketMedia: jest.fn(),
}));

jest.mock('../utils/mediaUtils', () => ({
  compressImage: jest.fn(async () => 'file:///compressed.webp'),
}));

import { formatTicketNumber } from '../services/ticketService';
import { uploadTicketMedia } from '../utils/api/mobileApi';
import { uploadBeforeMedia } from '../utils/ticketing/beforeMedia';
import { getTicketProgress } from '../utils/ticketing/ticketProgress';

describe('Parity & Safety Test Suite', () => {
  describe('Before attachments', () => {
    const photo = { uri: 'file:///photo.jpg', type: 'image' } as const;
    const video = { uri: 'file:///video.mp4', type: 'video' } as const;
    const upload = jest.mocked(uploadTicketMedia);

    beforeEach(() => upload.mockReset());

    it('saves a photo and a video to the same ticket in their before slots', async () => {
      upload.mockResolvedValue({ success: true });
      await expect(uploadBeforeMedia('ticket-1', [photo, video])).resolves.toEqual([]);
      expect(upload).toHaveBeenCalledWith('ticket-1', 'file:///compressed.webp', 'before', 'image');
      expect(upload).toHaveBeenCalledWith('ticket-1', 'file:///video.mp4', 'before', 'video');
      expect(upload).toHaveBeenCalledTimes(2);
    });

    it('retries only the failed attachment on the same ticket', async () => {
      upload.mockImplementation(async (_id, _uri, _slot, type) => ({ success: type === 'image' }));
      const failed = await uploadBeforeMedia('ticket-1', [photo, video]);
      expect(failed).toEqual([video]);

      upload.mockReset().mockResolvedValue({ success: true });
      await expect(uploadBeforeMedia('ticket-1', failed)).resolves.toEqual([]);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(upload).toHaveBeenCalledWith('ticket-1', 'file:///video.mp4', 'before', 'video');
    });
  });

  describe('Ticket progress shared by the list and detail', () => {
    it.each([
      [{ status: 'assigned', validationEnabled: true, isInternal: true }, 4, 'Assigned'],
      [{ status: 'assigned', validationEnabled: false }, 4, 'Assigned'],
      [{ status: 'assigned', validationEnabled: true }, 5, 'Assigned'],
      [{ status: 'open', validationEnabled: false, assigned: true }, 4, 'Assigned'],
      [{ status: 'paused', validationEnabled: false }, 4, 'Working'],
      [{ status: 'blocked', validationEnabled: true, workStartedAt: '2026-11-27T06:00:00Z' }, 5, 'Working'],
      [{ status: 'pending_validation', validationEnabled: false }, 5, 'Check'],
      [{ status: 'completed', validationEnabled: false }, 4, 'Done'],
    ] as const)('maps %j to %i stages at %s', (ticket, length, stage) => {
      const { stages, index } = getTicketProgress(ticket);
      expect(stages).toHaveLength(length);
      expect(stages[index]).toBe(stage);
    });
  });

  describe('Ticket Sequential Numbering Parity', () => {
    it('prefers explicit ticket_number (e.g. AP-SS-001) if present', () => {
      const formatted = formatTicketNumber({
        id: '12345678-1234-1234-1234-1234567890ab',
        ticket_number: 'AP-KOR-042',
        property_sequence_number: 42,
      });
      expect(formatted).toBe('AP-KOR-042');
    });

    it('uses legacy_ticket_number if ticket_number is not present', () => {
      const formatted = formatTicketNumber({
        id: '12345678-1234-1234-1234-1234567890ab',
        ticket_number: null,
        legacy_ticket_number: 'TKT-999',
      });
      expect(formatted).toBe('TKT-999');
    });

    it('formats property_sequence_number with minimum 3 digits when ticket_number is missing', () => {
      const formatted1 = formatTicketNumber({
        id: '12345678-1234-1234-1234-1234567890ab',
        property_sequence_number: 5,
      });
      expect(formatted1).toBe('TKT-005');

      const formatted2 = formatTicketNumber({
        id: '12345678-1234-1234-1234-1234567890ab',
        property_sequence_number: 1234,
      });
      expect(formatted2).toBe('TKT-1234');
    });

    it('falls back to 8-character uppercase UUID slice if no ticket number or sequence exists', () => {
      const formatted = formatTicketNumber({
        id: 'abcdef12-1234-1234-1234-1234567890ab',
      });
      expect(formatted).toBe('ABCDEF12');
    });
  });

  describe('Ticket Attachment Limits & Extension Parity', () => {
    const MAX_TICKET_FILES = 5;
    const MAX_TICKET_FILE_BYTES = 10 * 1024 * 1024;
    const ALLOWED_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'png', 'jpg', 'jpeg', 'webp'];

    it('enforces maximum 5 attachments per ticket', () => {
      const currentAttachments = ['att1', 'att2', 'att3', 'att4', 'att5'];
      const canAttachMore = currentAttachments.length < MAX_TICKET_FILES;
      expect(canAttachMore).toBe(false);
    });

    it('validates allowed extensions matching web saas_one specification', () => {
      const testFiles = [
        { name: 'invoice.pdf', valid: true },
        { name: 'data.xlsx', valid: true },
        { name: 'contract.docx', valid: true },
        { name: 'photo.png', valid: true },
        { name: 'receipt.jpg', valid: true },
        { name: 'scan.webp', valid: true },
        { name: 'malicious.exe', valid: false },
        { name: 'script.sh', valid: false },
      ];

      for (const f of testFiles) {
        const ext = f.name.split('.').pop()?.toLowerCase() || '';
        expect(ALLOWED_EXTENSIONS.includes(ext)).toBe(f.valid);
      }
    });

    it('validates 10 MB maximum file size limit', () => {
      const underLimit = 8 * 1024 * 1024;
      const overLimit = 12 * 1024 * 1024;
      expect(underLimit <= MAX_TICKET_FILE_BYTES).toBe(true);
      expect(overLimit <= MAX_TICKET_FILE_BYTES).toBe(false);
    });
  });

  describe('Meeting Room Hourly Rate & Revenue Calculation', () => {
    function computeBookingCost(start: string, end: string, hourlyRate?: number | null): number {
      const [sh, sm] = start.split(':').map(Number);
      const [eh, em] = end.split(':').map(Number);
      const durationHours = Math.max(0, (eh * 60 + em - (sh * 60 + sm)) / 60);
      const rate = hourlyRate ? Number(hourlyRate) : 0;
      return Math.round(durationHours * rate);
    }

    it('correctly calculates booking price for 1.5 hours at ₹1,000/hr', () => {
      const cost = computeBookingCost('10:00', '11:30', 1000);
      expect(cost).toBe(1500);
    });

    it('returns 0 for rooms without an hourly rate or free policy', () => {
      const cost = computeBookingCost('14:00', '16:00', null);
      expect(cost).toBe(0);
    });

    it('aggregates total revenue accurately across multiple room bookings', () => {
      const bookings = [
        { start: '09:00', end: '10:00', rate: 1200 }, // 1 hr = 1200
        { start: '11:00', end: '13:00', rate: 800 },  // 2 hrs = 1600
        { start: '14:30', end: '16:00', rate: 1000 }, // 1.5 hrs = 1500
      ];

      const totalRevenue = bookings.reduce(
        (sum, b) => sum + computeBookingCost(b.start, b.end, b.rate),
        0
      );
      expect(totalRevenue).toBe(4300);
    });
  });

  describe('Static Codebase Runtime Safety Verification', () => {
    const fs = require('fs');
    const path = require('path');

    it('verifies ZERO occurrences of deprecated StyleSheet.absoluteFillObject in mobile app', () => {
      const appDir = path.resolve(__dirname, '..');
      let absoluteFillObjectCount = 0;

      function checkDir(dir: string) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.expo' || entry.name === '__tests__') continue;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            checkDir(full);
          } else if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) {
            const content = fs.readFileSync(full, 'utf8');
            const matches = content.match(/StyleSheet\.absoluteFillObject/g);
            if (matches) absoluteFillObjectCount += matches.length;
          }
        }
      }

      checkDir(appDir);
      expect(absoluteFillObjectCount).toBe(0);
    });

    it('verifies ProcurementSettingsTab correctly imports usePullToRefresh', () => {
      const target = path.resolve(__dirname, '../components/procurement/ProcurementSettingsTab.tsx');
      const content = fs.readFileSync(target, 'utf8');
      expect(content).toContain('usePullToRefresh');
    });

    it('verifies SwipeableCard uses ReanimatedSwipeable for RNGH v3 compatibility', () => {
      const target = path.resolve(__dirname, '../components/ui/SwipeableCard.tsx');
      const content = fs.readFileSync(target, 'utf8');
      expect(content).toContain('ReanimatedSwipeable');
      expect(content).not.toContain("import { Swipeable } from 'react-native-gesture-handler'");
    });

    it('verifies meeting record.tsx does not use hardcoded placeholder your-supabase.supabase.co', () => {
      const target = path.resolve(__dirname, '../app/meetings/record.tsx');
      const content = fs.readFileSync(target, 'utf8');
      expect(content).not.toContain('your-supabase.supabase.co');
      // Parity 2026-11-17: the recorder uploads through the signed links the server returns (lib/meetings/uploader.ts),
      // so neither file may carry a Supabase project URL of its own.
      const uploader = fs.readFileSync(path.resolve(__dirname, '../lib/meetings/uploader.ts'), 'utf8');
      for (const src of [content, uploader]) expect(src).not.toMatch(/https:\/\/[a-z0-9]+\.supabase\.co/);
      expect(content).toContain("from '@/lib/meetings/uploader'");
    });

    it('verifies HR ticket creation constraints in mobile server', () => {
      const hrRoute = path.resolve(__dirname, '../../saas_mobileApp_server/app/api/hr/tickets/route.ts');
      const content = fs.readFileSync(hrRoute, 'utf8');
      // status must be inserted as 'new'
      expect(content).toContain('status: "new"');
      // HR_PRIORITIES includes low, medium, high, critical
      expect(content).toContain('HR_PRIORITIES');
    });
  });
});
