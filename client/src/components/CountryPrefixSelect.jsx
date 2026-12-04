// [Hydrogen 4] Shared Country Prefix selector used by Contact Import, Campaign Creation, & Manual Dialer
import React from 'react';
import { COUNTRY_PREFIX_OPTIONS, isPresetPrefix } from '../utils/countryPrefixes';

export default function CountryPrefixSelect({
  id,
  value,
  onChange,
  includeAuto = false,
  autoLabel = 'Use Contact Upload Prefix (Default: +1)',
  className = '',
  style = {},
}) {
  const safeValue = value ?? (includeAuto ? 'auto' : '+1');
  const isCustom = safeValue !== 'auto' && !isPresetPrefix(safeValue);
  const selectValue = isCustom ? '__custom__' : safeValue;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <select
        id={id}
        value={selectValue}
        onChange={(e) => {
          const val = e.target.value;
          if (val === '__custom__') {
            onChange(isCustom ? safeValue : '+');
          } else {
            onChange(val);
          }
        }}
        className={className}
        style={style}
      >
        {includeAuto && <option value="auto">{autoLabel}</option>}
        {COUNTRY_PREFIX_OPTIONS.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.label}
          </option>
        ))}
        <option value="__custom__">Custom Country Prefix (+...)</option>
      </select>

      {isCustom && (
        <input
          type="text"
          value={safeValue}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d+]/g, '');
            const cleanDigits = raw.replace(/\+/g, '').slice(0, 4);
            onChange(cleanDigits ? `+${cleanDigits}` : '+');
          }}
          placeholder="Enter prefix e.g. +65 or +971"
          maxLength={6}
          className={className}
          style={style}
        />
      )}
    </div>
  );
}
