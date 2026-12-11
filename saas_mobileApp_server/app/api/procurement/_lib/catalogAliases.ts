/* Port of the alias helpers from web saas_one/backend/lib/procurement/pricingAndAliasService.ts
   (normalizeText + CANONICAL_PROPERTY_ALIASES), used by /api/procurement/aliases. */

export function normalizeText(text: string): string {
    if (!text) return '';
    return text
        .toLowerCase()
        .replace(/[\-_,\.\(\)\[\]\/]/g, ' ') // replace punctuation with space
        .replace(/\s+/g, ' ')               // collapse multiple spaces
        .trim();
}

export interface ResolvedPropertyAlias {
    property_id: string;
    property_name: string;
    floor_tag: string;
    confidence: 'exact' | 'alias' | 'unmapped';
}

export const CANONICAL_PROPERTY_ALIASES = [
    { alias: 'sigma 2nd floor', canonicalName: 'Rabale', floorTag: '2nd Floor' },
    { alias: 'sigma 7th floor', canonicalName: 'Rabale', floorTag: '7th Floor' },
    { alias: 'sigma rabale', canonicalName: 'Rabale', floorTag: 'All Floors' },
    { alias: 'rabale', canonicalName: 'Rabale', floorTag: 'All Floors' },

    { alias: '3i crescent solitaire', canonicalName: '3i Cresent', floorTag: 'All Floors' },
    { alias: '3i crescent', canonicalName: '3i Cresent', floorTag: 'All Floors' },
    { alias: '3i cresent', canonicalName: '3i Cresent', floorTag: 'All Floors' },

    { alias: 'ss plaza', canonicalName: 'SS Plaza', floorTag: 'All Floors' },

    { alias: 'mygate', canonicalName: 'MyGate', floorTag: 'All Floors' },
    { alias: 'mygate vkg', canonicalName: 'MyGate', floorTag: 'All Floors' },

    { alias: 'nrk star indore', canonicalName: 'Indore', floorTag: 'All Floors' },
    { alias: 'nrk star', canonicalName: 'Indore', floorTag: 'All Floors' },
    { alias: 'indore', canonicalName: 'Indore', floorTag: 'All Floors' },

    { alias: 'sky mark noida', canonicalName: 'Noida', floorTag: 'All Floors' },
    { alias: 'arcil sky mark noida', canonicalName: 'Noida', floorTag: 'All Floors' },
    { alias: 'arcil sky mark', canonicalName: 'Noida', floorTag: 'All Floors' },
    { alias: 'noida', canonicalName: 'Noida', floorTag: 'All Floors' },

    { alias: 'mafatlal chember a', canonicalName: 'Mafatlal Chambers , A wing', floorTag: 'A Wing' },
    { alias: 'mafatlal chambers a', canonicalName: 'Mafatlal Chambers , A wing', floorTag: 'A Wing' },
    { alias: 'a wing mafatlal', canonicalName: 'Mafatlal Chambers , A wing', floorTag: 'A Wing' },
    { alias: 'a wing', canonicalName: 'Mafatlal Chambers , A wing', floorTag: 'A Wing' },

    { alias: 'mafatlal chember b', canonicalName: 'Mafatlal Chambers , B wing', floorTag: 'B Wing' },
    { alias: 'mafatlal chambers b', canonicalName: 'Mafatlal Chambers , B wing', floorTag: 'B Wing' },
    { alias: 'b wing mafatlal', canonicalName: 'Mafatlal Chambers , B wing', floorTag: 'B Wing' },
    { alias: 'b wing', canonicalName: 'Mafatlal Chambers , B wing', floorTag: 'B Wing' },

    { alias: 'mafatlal chember c', canonicalName: 'Mafatlal Chambers , C wing', floorTag: 'C Wing' },
    { alias: 'mafatlal chambers c', canonicalName: 'Mafatlal Chambers , C wing', floorTag: 'C Wing' },
    { alias: 'c wing mafatlal', canonicalName: 'Mafatlal Chambers , C wing', floorTag: 'C Wing' },
    { alias: 'c wing', canonicalName: 'Mafatlal Chambers , C wing', floorTag: 'C Wing' },

    { alias: 'mafatlal chember d', canonicalName: 'Mafatlal Chambers , D wing', floorTag: 'D Wing' },
    { alias: 'mafatlal chambers d', canonicalName: 'Mafatlal Chambers , D wing', floorTag: 'D Wing' },
    { alias: 'd wing mafatlal', canonicalName: 'Mafatlal Chambers , D wing', floorTag: 'D Wing' },
    { alias: 'd wing', canonicalName: 'Mafatlal Chambers , D wing', floorTag: 'D Wing' },

    { alias: 'mahindra finance delhi', canonicalName: 'Mahindra Finance - Delhi', floorTag: 'All Floors' },
    { alias: 'mumbai', canonicalName: 'Mumbai', floorTag: 'All Floors' },
    { alias: 'quess house', canonicalName: 'Quess House', floorTag: 'All Floors' },
    { alias: 'byculla r kion', canonicalName: 'Byculla - R Kion', floorTag: 'All Floors' },
    { alias: 'ho byculla', canonicalName: 'HO - Byculla', floorTag: 'All Floors' },
    { alias: 'bajaj kolkata', canonicalName: 'Bajaj Kolkata', floorTag: 'All Floors' },
    { alias: 'amr altruist', canonicalName: 'AMR Altruist', floorTag: 'All Floors' },
];
