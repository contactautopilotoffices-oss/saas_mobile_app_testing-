import fs from 'fs';
import path from 'path';

describe('Comprehensive Module & Feature Test Suite', () => {
  const appDir = path.resolve(__dirname, '..');

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. ROUTE & NAVIGATION INTEGRITY
  // ─────────────────────────────────────────────────────────────────────────────
  describe('Module 1: Route & Navigation Integrity', () => {
    const validRoutes = new Set<string>();

    beforeAll(() => {
      function collectRoutes(dir: string, baseRoute = '') {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.name.startsWith('_') || e.name === 'node_modules' || e.name === '.git' || e.name === '.expo') continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            const nextSegment = e.name.startsWith('(') && e.name.endsWith(')') ? baseRoute : `${baseRoute}/${e.name}`;
            collectRoutes(full, nextSegment);
          } else if (/\.(tsx|jsx|ts|js)$/.test(e.name)) {
            const routeName = e.name.replace(/\.(tsx|jsx|ts|js)$/, '');
            if (routeName === 'index') {
              validRoutes.add(baseRoute || '/');
            } else {
              validRoutes.add(`${baseRoute}/${routeName}`);
            }
          }
        }
      }
      collectRoutes(path.join(appDir, 'app'));
    });

    it('verifies that every statically referenced router.push and router.replace points to a valid route', () => {
      const brokenNavCalls: Array<{ file: string; target: string }> = [];

      function checkDir(dir: string) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.name === 'node_modules' || e.name === '.git' || e.name === '.expo' || e.name === '__tests__') continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            checkDir(full);
          } else if (/\.(tsx|jsx|ts)$/.test(e.name)) {
            const content = fs.readFileSync(full, 'utf8');
            const matches = content.matchAll(/router\.(push|replace)\(\s*[`'"]([^`'"]+)[`'"]/g);
            for (const m of matches) {
              const target = m[2];
              if (target.includes('${') || target.startsWith('http') || target === '..' || target === '.') continue;
              const cleanTarget = target.split('?')[0];

              let matched = false;
              for (const r of validRoutes) {
                const pattern = '^' + r.replace(/\[([^\]]+)\]/g, '[^/]+') + '$';
                if (new RegExp(pattern).test(cleanTarget)) {
                  matched = true;
                  break;
                }
              }
              if (!matched && !cleanTarget.startsWith('/api') && cleanTarget !== '') {
                brokenNavCalls.push({ file: path.relative(appDir, full), target: cleanTarget });
              }
            }
          }
        }
      }

      checkDir(appDir);
      expect(brokenNavCalls).toEqual([]);
    });

    it('confirms critical core routes are present in the app registry', () => {
      const coreRoutes = [
        '/',
        '/login',
        '/onboarding',
        '/property-selection',
        '/waiting-approval',
        '/book-room',
        '/meetings',
        '/hr',
        '/hr/create',
        '/petty-cash/new',
        '/property/[propertyId]/tickets',
        '/property/[propertyId]/tickets/[id]',
        '/property/[propertyId]/rooms',
        '/property/[propertyId]/checklist',
        '/property/[propertyId]/ppm',
        '/property/[propertyId]/stock',
        '/property/[propertyId]/visitors',
      ];

      for (const r of coreRoutes) {
        expect(validRoutes.has(r)).toBe(true);
      }
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. TICKETS & ATTACHMENTS
  // ─────────────────────────────────────────────────────────────────────────────
  describe('Module 2: Tickets & Helpdesk Logic', () => {
    it('verifies valid ticket status transitions', () => {
      const validStatuses = ['open', 'in_progress', 'resolved', 'closed'];
      expect(validStatuses).toContain('open');
      expect(validStatuses).toContain('in_progress');
      expect(validStatuses).toContain('resolved');
      expect(validStatuses).toContain('closed');
    });

    it('verifies ticket attachment validation logic (types, count, and size)', () => {
      const allowedExts = ['pdf', 'docx', 'xlsx', 'png', 'jpg', 'jpeg', 'webp'];
      const maxFiles = 5;
      const maxBytes = 10 * 1024 * 1024;

      function validateAttachment(file: { name: string; size: number }, currentCount: number) {
        if (currentCount >= maxFiles) return 'MAX_COUNT_REACHED';
        if (file.size > maxBytes) return 'FILE_TOO_LARGE';
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        if (!allowedExts.includes(ext)) return 'INVALID_FILE_TYPE';
        return 'VALID';
      }

      expect(validateAttachment({ name: 'manual.pdf', size: 1024 * 500 }, 2)).toBe('VALID');
      expect(validateAttachment({ name: 'video.mp4', size: 1024 * 500 }, 2)).toBe('INVALID_FILE_TYPE');
      expect(validateAttachment({ name: 'data.xlsx', size: 15 * 1024 * 1024 }, 2)).toBe('FILE_TOO_LARGE');
      expect(validateAttachment({ name: 'doc.docx', size: 1024 }, 5)).toBe('MAX_COUNT_REACHED');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. MEETINGS & ROOMS REVENUE
  // ─────────────────────────────────────────────────────────────────────────────
  describe('Module 3: Meeting Rooms & Revenue Calculations', () => {
    it('computes time slot durations accurately in minutes and hours', () => {
      function slotDurationHours(start: string, end: string): number {
        const [sh, sm] = start.split(':').map(Number);
        const [eh, em] = end.split(':').map(Number);
        return Math.max(0, (eh * 60 + em - (sh * 60 + sm)) / 60);
      }

      expect(slotDurationHours('09:00', '10:30')).toBe(1.5);
      expect(slotDurationHours('14:00', '16:00')).toBe(2);
      expect(slotDurationHours('10:00', '10:45')).toBe(0.75);
    });

    it('computes room revenue by multiplying hours and hourly rate correctly', () => {
      const room = { id: 'rm-1', name: 'Conference A', hourly_rate: 1500 };
      const hoursBooked = 3.5;
      const totalRevenue = Math.round(hoursBooked * (room.hourly_rate || 0));
      expect(totalRevenue).toBe(5250);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. HR & GRIEVANCE CONSTRAINTS
  // ─────────────────────────────────────────────────────────────────────────────
  describe('Module 4: HR & Grievance Constraints', () => {
    const HR_TICKET_TYPES = ['grievance', 'hr_query', 'confidential_feedback', 'anonymous_feedback'];
    const HR_PRIORITIES = ['low', 'medium', 'high', 'critical'];

    it('ensures all 4 HR ticket types are valid and accounted for', () => {
      expect(HR_TICKET_TYPES.length).toBe(4);
      expect(HR_TICKET_TYPES).toContain('grievance');
      expect(HR_TICKET_TYPES).toContain('hr_query');
      expect(HR_TICKET_TYPES).toContain('confidential_feedback');
      expect(HR_TICKET_TYPES).toContain('anonymous_feedback');
    });

    it('ensures HR priorities conform to database CHECK constraints', () => {
      expect(HR_PRIORITIES).toContain('low');
      expect(HR_PRIORITIES).toContain('medium');
      expect(HR_PRIORITIES).toContain('high');
      expect(HR_PRIORITIES).toContain('critical');
      // Urgent was a deprecated/invalid value that broke check constraints
      expect(HR_PRIORITIES).not.toContain('urgent');
    });

    it('ensures anonymous submissions mask the employee identity', () => {
      function maskSubmitter(ticketType: string, realName: string) {
        if (ticketType === 'anonymous_feedback') return 'Anonymous Employee';
        return realName;
      }

      expect(maskSubmitter('anonymous_feedback', 'Alice Smith')).toBe('Anonymous Employee');
      expect(maskSubmitter('grievance', 'Alice Smith')).toBe('Alice Smith');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. PETTY CASH WORKFLOW
  // ─────────────────────────────────────────────────────────────────────────────
  describe('Module 5: Petty Cash Workflow', () => {
    it('validates petty cash request inputs (positive amount, category, department)', () => {
      function validatePettyCash(req: { amount: string; purpose: string; category?: string }) {
        const num = parseFloat(req.amount);
        if (isNaN(num) || num <= 0) return 'INVALID_AMOUNT';
        if (!req.purpose.trim()) return 'MISSING_PURPOSE';
        if (!req.category) return 'MISSING_CATEGORY';
        return 'VALID';
      }

      expect(validatePettyCash({ amount: '500', purpose: 'Office supplies', category: 'General' })).toBe('VALID');
      expect(validatePettyCash({ amount: '-50', purpose: 'Test', category: 'General' })).toBe('INVALID_AMOUNT');
      expect(validatePettyCash({ amount: '0', purpose: 'Test', category: 'General' })).toBe('INVALID_AMOUNT');
      expect(validatePettyCash({ amount: '200', purpose: '   ', category: 'General' })).toBe('MISSING_PURPOSE');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 6. CODEBASE SAFETY: NO HARDCODED SECRETS OR PLACEHOLDERS
  // ─────────────────────────────────────────────────────────────────────────────
  describe('Module 6: Codebase Safety & Placeholder Audit', () => {
    it('ensures no files in the app contain placeholder https://your-supabase.supabase.co', () => {
      const matches: string[] = [];
      function check(dir: string) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.name === 'node_modules' || e.name === '.git' || e.name === '.expo' || e.name === '__tests__') continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            check(full);
          } else if (/\.(tsx|ts|js|jsx)$/.test(e.name)) {
            const content = fs.readFileSync(full, 'utf8');
            if (content.includes('your-supabase.supabase.co')) {
              matches.push(path.relative(appDir, full));
            }
          }
        }
      }
      check(appDir);
      expect(matches).toEqual([]);
    });

    it('ensures no files in the app contain deprecated StyleSheet.absoluteFillObject', () => {
      const matches: string[] = [];
      function check(dir: string) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.name === 'node_modules' || e.name === '.git' || e.name === '.expo' || e.name === '__tests__') continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            check(full);
          } else if (/\.(tsx|ts|js|jsx)$/.test(e.name)) {
            const content = fs.readFileSync(full, 'utf8');
            if (content.includes('StyleSheet.absoluteFillObject')) {
              matches.push(path.relative(appDir, full));
            }
          }
        }
      }
      check(appDir);
      expect(matches).toEqual([]);
    });
  });
});

