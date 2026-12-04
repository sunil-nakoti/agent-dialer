// [Hydrogen 4] Shared multi-country phone number helper (keeps Contact phone1/2/3 compatible with 10-digit storage while supporting selectable +1 / +91 / custom prefixes)
'use strict';

const COUNTRY_PRESETS = [
  { code: '+1',   label: 'US / Canada (+1)',   timezone: 'America/New_York' },
  { code: '+91',  label: 'India (+91)',         timezone: 'Asia/Kolkata' },
  { code: '+44',  label: 'UK (+44)',            timezone: 'Europe/London' },
  { code: '+61',  label: 'Australia (+61)',     timezone: 'Australia/Sydney' },
  { code: '+971', label: 'UAE (+971)',          timezone: 'Asia/Dubai' },
  { code: '+49',  label: 'Germany (+49)',       timezone: 'Europe/Berlin' },
  { code: '+33',  label: 'France (+33)',        timezone: 'Europe/Paris' },
];

// Ordered longest-prefix-first so +971 matches before +9/+91, etc.
const KNOWN_PREFIX_CODES = COUNTRY_PRESETS
  .map((c) => c.code)
  .sort((a, b) => b.length - a.length);

/**
 * Validates and normalizes a user-supplied prefix like "91", "+91", or "auto".
 * Returns `'auto'` if allowed and requested, valid `+<digits>`, or `fallback`.
 */
function sanitizeCountryPrefix(prefix, fallback = '+1', allowAuto = false) {
  if (allowAuto && (!prefix || String(prefix).trim().toLowerCase() === 'auto')) {
    return 'auto';
  }
  if (!prefix) return fallback;
  const cleaned = String(prefix).trim().replace(/[^\d+]/g, '');
  const withPlus = cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
  if (/^\+[1-9]\d{0,3}$/.test(withPlus)) {
    return withPlus;
  }
  return fallback;
}

/**
 * Maps a country calling code to a sane default IANA timezone when CSV lacks TIMEZONE.
 */
function getDefaultTimezoneForPrefix(prefix = '+1') {
  const clean = sanitizeCountryPrefix(prefix, '+1', false);
  const hit = COUNTRY_PRESETS.find((c) => c.code === clean);
  return hit ? hit.timezone : 'America/New_York';
}

/**
 * Extracts a 10-digit (or national) phone number for Contact.phone1/2/3 storage
 * plus the resolved `countryCode`, preserving 10-digit compatibility across all existing tabs/controllers.
 *
 * Examples with selectedPrefix='+91':
 *   '9876543210'     -> { phone: '9876543210', countryCode: '+91' }
 *   '09876543210'    -> { phone: '9876543210', countryCode: '+91' }
 *   '919876543210'   -> { phone: '9876543210', countryCode: '+91' }
 *   '+919876543210'  -> { phone: '9876543210', countryCode: '+91' }
 *   '+12025551234'   -> { phone: '2025551234', countryCode: '+1' }
 *
 * @param {string} rawPhone
 * @param {string} [selectedPrefix='+1']
 * @returns {{ phone: string, countryCode: string } | null}
 */
function parseImportPhone(rawPhone, selectedPrefix = '+1') {
  if (!rawPhone) return null;
  const fallbackPrefix = sanitizeCountryPrefix(selectedPrefix, '+1', false);
  const rawStr = String(rawPhone).trim();
  const hasPlus = rawStr.startsWith('+');
  const digits = rawStr.replace(/\D/g, '');
  if (!digits) return null;

  // 1. Explicit E.164 starting with '+' in CSV -> preserve exact country prefix from CSV
  if (hasPlus && /^[1-9]\d{7,14}$/.test(digits)) {
    const fallbackDigits = fallbackPrefix.replace('+', '');
    // Prefer matching selected prefix first if ambiguous (e.g. both share leading digit)
    if (digits.startsWith(fallbackDigits) && digits.length > fallbackDigits.length) {
      const rest = digits.slice(fallbackDigits.length);
      if (/^\d{7,12}$/.test(rest)) {
        return { phone: rest, countryCode: fallbackPrefix };
      }
    }
    for (const code of KNOWN_PREFIX_CODES) {
      const codeDigits = code.replace('+', '');
      if (digits.startsWith(codeDigits) && digits.length > codeDigits.length) {
        const rest = digits.slice(codeDigits.length);
        if (/^\d{7,12}$/.test(rest)) {
          return { phone: rest, countryCode: code };
        }
      }
    }
    // Generic custom country code in CSV (assume 10-digit subscriber if length >= 11)
    if (digits.length >= 11) {
      const ccDigits = digits.slice(0, digits.length - 10);
      return { phone: digits.slice(-10), countryCode: `+${ccDigits}` };
    }
    return { phone: digits, countryCode: fallbackPrefix };
  }

  // 2. Local number starting with '0' (e.g., 09876543210 in India/UK) -> strip leading 0
  if (/^0\d{7,12}$/.test(digits)) {
    const local = digits.slice(1);
    if (local.length === 10 || fallbackPrefix !== '+1') {
      return { phone: local, countryCode: fallbackPrefix };
    }
  }

  // 3. Exact 10-digit national number -> keeps existing 10-digit behavior 100%
  if (digits.length === 10) {
    return { phone: digits, countryCode: fallbackPrefix };
  }

  // 4. Un-plussed international starting with selected prefix digits (e.g. 919876543210 for +91, 12025551234 for +1)
  const prefixDigits = fallbackPrefix.replace('+', '');
  if (digits.startsWith(prefixDigits)) {
    const rest = digits.slice(prefixDigits.length);
    if (rest.length === 10 || (fallbackPrefix !== '+1' && /^\d{7,12}$/.test(rest))) {
      return { phone: rest, countryCode: fallbackPrefix };
    }
  }

  // 5. Fallback for non-US countries with 7-12 digit local numbers (e.g. AU/UAE 9-digit mobile)
  if (fallbackPrefix !== '+1' && digits.length >= 7 && digits.length <= 12) {
    return { phone: digits, countryCode: fallbackPrefix };
  }

  // 6. Standard US 11-digit starting with '1' even if default prefix wasn't +1
  if (digits.length === 11 && digits.startsWith('1')) {
    return { phone: digits.slice(1), countryCode: '+1' };
  }

  return null;
}

/**
 * Converts a stored Contact/input phone number into strict E.164 (`+...`) for Twilio/Telnyx dialing.
 *
 * Precedence:
 *   1. If `phone` already starts with valid `+...`, keep it untouched.
 *   2. Determine prefix:
 *        - If `campaignPrefix` is explicit (e.g. '+91', '+1'), use `campaignPrefix`.
 *        - If `campaignPrefix` is `'auto'` (or omitted), use `contactCountryCode || '+1'`.
 *
 * @param {string} phone
 * @param {string} [campaignPrefix='auto']
 * @param {string|null} [contactCountryCode=null]
 * @returns {string|null}
 */
function formatForDialing(phone, campaignPrefix = 'auto', contactCountryCode = null) {
  if (!phone) return null;
  const raw = String(phone).trim();
  const trimmed = raw.replace(/[^\d+]/g, '');
  if (!trimmed) return null;

  // Already explicit E.164 -> always honor exact prefix
  if (/^\+[1-9]\d{7,14}$/.test(trimmed)) {
    return trimmed;
  }

  // Reject malformed '+' inside digits
  const digits = trimmed.replace(/\+/g, '');
  if (!digits) return null;

  const normalizedCampaign = sanitizeCountryPrefix(campaignPrefix, 'auto', true);
  const effectivePrefix =
    normalizedCampaign !== 'auto'
      ? normalizedCampaign
      : sanitizeCountryPrefix(contactCountryCode, '+1', false);

  const prefixDigits = effectivePrefix.replace('+', '');
  let local = digits;

  // Strip trunk leading '0' for non-NANP local numbers (e.g. 09876543210 -> 9876543210)
  if (effectivePrefix !== '+1' && /^0\d{7,14}$/.test(local)) {
    local = local.slice(1);
  }

  // If number already includes the effective country code without '+' (e.g. 919876543210 for +91 or 12025551234 for +1)
  if (local.startsWith(prefixDigits)) {
    const remainder = local.slice(prefixDigits.length);
    if (remainder.length === 10 || (effectivePrefix !== '+1' && /^\d{7,12}$/.test(remainder))) {
      const candidate = `+${local}`;
      if (/^\+[1-9]\d{7,14}$/.test(candidate)) return candidate;
    }
  }

  // Standard 10-digit US fallback (if local is 11 digits starting with '1' and effectivePrefix is +1)
  if (effectivePrefix === '+1' && /^1\d{10}$/.test(local)) {
    return `+${local}`;
  }

  if (local.length === 10 || (effectivePrefix !== '+1' && /^\d{7,12}$/.test(local))) {
    const candidate = `${effectivePrefix}${local}`;
    if (/^\+[1-9]\d{7,14}$/.test(candidate)) return candidate;
  }

  return null;
}

/**
 * Generates E.164, un-plussed, and 10-digit/local variants for safe Contact & DNC matching
 * regardless of country code length (+1, +91, +44, +971, etc.).
 */
function extractLookupVariants(rawPhone) {
  if (!rawPhone) return [];
  const trimmed = String(rawPhone).trim().replace(/[^\d+]/g, '');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return [];

  const variants = new Set();
  if (trimmed.startsWith('+')) variants.add(trimmed);
  variants.add(`+${digits}`);
  variants.add(digits);

  // Strip known country code prefixes so both 10-digit US and 10-digit IN/UK numbers match cleanly
  for (const code of KNOWN_PREFIX_CODES) {
    const codeDigits = code.replace('+', '');
    if (digits.startsWith(codeDigits) && digits.length > codeDigits.length) {
      const rest = digits.slice(codeDigits.length);
      if (rest.length >= 7) variants.add(rest);
    }
  }

  if (digits.length > 10) {
    variants.add(digits.slice(-10));
  }

  return Array.from(variants);
}

module.exports = {
  COUNTRY_PRESETS,
  sanitizeCountryPrefix,
  getDefaultTimezoneForPrefix,
  parseImportPhone,
  formatForDialing,
  extractLookupVariants,
};
