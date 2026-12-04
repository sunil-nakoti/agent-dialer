// [Hydrogen 4] Shared frontend country prefix catalog for Contact Import, Campaign Creation, & Manual Dialer

export const COUNTRY_PREFIX_OPTIONS = [
  { code: '+1',   label: '+1 (US / Canada)',   timezone: 'America/New_York' },
  { code: '+91',  label: '+91 (India)',         timezone: 'Asia/Kolkata' },
  { code: '+44',  label: '+44 (UK)',            timezone: 'Europe/London' },
  { code: '+61',  label: '+61 (Australia)',     timezone: 'Australia/Sydney' },
  { code: '+971', label: '+971 (UAE)',          timezone: 'Asia/Dubai' },
  { code: '+49',  label: '+49 (Germany)',       timezone: 'Europe/Berlin' },
  { code: '+33',  label: '+33 (France)',        timezone: 'Europe/Paris' },
];

export const isPresetPrefix = (code) => COUNTRY_PREFIX_OPTIONS.some((c) => c.code === code);

/**
 * Formats a manual-dial phone input using a selected prefix unless the user
 * already typed an explicit `+...` E.164 international number.
 */
export function applyCountryPrefix(rawPhone, selectedPrefix = '+1') {
  const cleaned = String(rawPhone || '').trim().replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;

  const cleanPrefix = (selectedPrefix || '+1').trim().startsWith('+')
    ? (selectedPrefix || '+1').trim()
    : `+${(selectedPrefix || '1').replace(/\D/g, '')}`;

  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';

  const local = cleanPrefix !== '+1' && digits.startsWith('0') && digits.length > 7
    ? digits.slice(1)
    : digits;

  const prefixDigits = cleanPrefix.replace('+', '');
  if (local.startsWith(prefixDigits) && local.length >= prefixDigits.length + 7) {
    return `+${local}`;
  }
  return `${cleanPrefix}${local}`;
}
