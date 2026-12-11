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
}));

import {
  isRouteAllowedForRole,
  getRoleModuleSegments,
  isTechRole,
  isItRole,
  isDesignRole,
  isDepartmentConsoleRole,
  hasTechRole,
  hasDepartmentRole,
  TECH_NAV_ROLES,
  IT_NAV_ROLES,
  DESIGN_NAV_ROLES,
  DEPARTMENT_CONSOLE_ROLES,
} from '../utils/roleNavFilter';

import {
  isCreditFreeBookingRole,
  CREDIT_FREE_BOOKING_ROLES,
} from '../services/meetingRoomService';

describe('Role Parity: Tech, IT, and Design Roles', () => {
  describe('Predicates & Role Grouping', () => {
    it('correctly identifies tech role', () => {
      expect(isTechRole('tech')).toBe(true);
      expect(isTechRole('TECH')).toBe(true);
      expect(isTechRole('staff')).toBe(false);
      expect(isTechRole(null)).toBe(false);
      expect(TECH_NAV_ROLES).toContain('tech');
    });

    it('correctly identifies it role', () => {
      expect(isItRole('it')).toBe(true);
      expect(isItRole('IT')).toBe(true);
      expect(isItRole('tech')).toBe(false);
      expect(isItRole(undefined)).toBe(false);
      expect(IT_NAV_ROLES).toContain('it');
    });

    it('correctly identifies design role', () => {
      expect(isDesignRole('design')).toBe(true);
      expect(isDesignRole('DESIGN')).toBe(true);
      expect(isDesignRole('tech')).toBe(false);
      expect(isDesignRole('it')).toBe(false);
      expect(DESIGN_NAV_ROLES).toContain('design');
    });

    it('correctly identifies department console roles (IT and Design)', () => {
      expect(isDepartmentConsoleRole('it')).toBe(true);
      expect(isDepartmentConsoleRole('design')).toBe(true);
      expect(isDepartmentConsoleRole('tech')).toBe(false);
      expect(isDepartmentConsoleRole('staff')).toBe(false);
      expect(DEPARTMENT_CONSOLE_ROLES).toEqual(['it', 'design']);
    });

    it('checks membership for tech and department roles', () => {
      const techOrgUser = { org_role: 'tech', properties: [] };
      expect(hasTechRole(techOrgUser)).toBe(true);
      expect(hasDepartmentRole('it', techOrgUser)).toBe(false);

      const itPropUser = { org_role: 'member', properties: [{ role: 'it' }] };
      expect(hasDepartmentRole('it', itPropUser)).toBe(true);
      expect(hasDepartmentRole('design', itPropUser)).toBe(false);

      const designUser = { org_role: 'design', properties: [] };
      expect(hasDepartmentRole('design', designUser)).toBe(true);
      expect(hasTechRole(designUser)).toBe(false);
    });
  });

  describe('Module Access & Screen Guard for Tech', () => {
    it('grants tech role access to core operations, utilities, PPM, and assets', () => {
      const allowed = getRoleModuleSegments('tech');
      expect(allowed).not.toBeNull();
      expect(allowed).toContain('tickets');
      expect(allowed).toContain('water');
      expect(allowed).toContain('diesel');
      expect(allowed).toContain('electricity');
      expect(allowed).toContain('ppm');
      expect(allowed).toContain('assets');
      expect(allowed).toContain('visitors');
      expect(allowed).toContain('checklist');
      expect(allowed).not.toContain('flow-map');
    });

    it('allows relative routes for tech', () => {
      expect(isRouteAllowedForRole('tickets', 'tech')).toBe(true);
      expect(isRouteAllowedForRole('water', 'tech')).toBe(true);
      expect(isRouteAllowedForRole('diesel', 'tech')).toBe(true);
      expect(isRouteAllowedForRole('ppm', 'tech')).toBe(true);
      expect(isRouteAllowedForRole('assets', 'tech')).toBe(true);
    });

    it('allows absolute routes for tech', () => {
      expect(isRouteAllowedForRole('/tasks', 'tech')).toBe(true);
      expect(isRouteAllowedForRole('/meetings', 'tech')).toBe(true);
      expect(isRouteAllowedForRole('/petty-cash', 'tech')).toBe(true);
    });
  });

  describe('Module Access & Screen Guard for IT', () => {
    it('grants IT role access to assets, tickets, and meeting rooms', () => {
      const allowed = getRoleModuleSegments('it');
      expect(allowed).not.toBeNull();
      expect(allowed).toContain('assets');
      expect(allowed).toContain('rooms');
      expect(allowed).toContain('tickets');
      expect(allowed).toContain('dashboard');
    });

    it('blocks IT from irrelevant property modules like procurement and cafeteria', () => {
      expect(isRouteAllowedForRole('assets', 'it')).toBe(true);
      expect(isRouteAllowedForRole('rooms', 'it')).toBe(true);
      expect(isRouteAllowedForRole('tickets', 'it')).toBe(true);
      expect(isRouteAllowedForRole('procurement', 'it')).toBe(false);
      expect(isRouteAllowedForRole('cafeteria', 'it')).toBe(false);
      expect(isRouteAllowedForRole('diesel', 'it')).toBe(false);
    });
  });

  describe('Module Access & Screen Guard for Design', () => {
    it('grants Design role access to rooms, tickets, and dashboard', () => {
      const allowed = getRoleModuleSegments('design');
      expect(allowed).not.toBeNull();
      expect(allowed).toContain('rooms');
      expect(allowed).toContain('tickets');
      expect(allowed).toContain('dashboard');
    });

    it('blocks Design from utilities and operations modules', () => {
      expect(isRouteAllowedForRole('rooms', 'design')).toBe(true);
      expect(isRouteAllowedForRole('tickets', 'design')).toBe(true);
      expect(isRouteAllowedForRole('diesel', 'design')).toBe(false);
      expect(isRouteAllowedForRole('procurement', 'design')).toBe(false);
      expect(isRouteAllowedForRole('cafeteria', 'design')).toBe(false);
    });
  });

  describe('Meeting Room Credit-Free Booking Parity', () => {
    it('recognizes both IT and Design as credit-free booking roles matching web', () => {
      expect(CREDIT_FREE_BOOKING_ROLES).toContain('it');
      expect(CREDIT_FREE_BOOKING_ROLES).toContain('design');
      expect(isCreditFreeBookingRole('it')).toBe(true);
      expect(isCreditFreeBookingRole('design')).toBe(true);
      expect(isCreditFreeBookingRole('IT')).toBe(true);
      expect(isCreditFreeBookingRole('DESIGN')).toBe(true);
    });

    it('tech books without credits (web 6e828548)', () => {
      expect(CREDIT_FREE_BOOKING_ROLES).toContain('tech');
      expect(isCreditFreeBookingRole('tech')).toBe(true);
    });

    it('tenant and staff are not credit-free bookers', () => {
      expect(isCreditFreeBookingRole('tenant')).toBe(false);
      expect(isCreditFreeBookingRole('staff')).toBe(false);
      expect(isCreditFreeBookingRole(null)).toBe(false);
    });
  });
});
