// client/src/pages/super-admin/ImageUploadField.jsx
import React, { useEffect, useRef, useState } from 'react';

const API = import.meta.env.VITE_BACKEND_URL || '';

export const MAX_IMAGE_MB = 10;
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];

export function isValidImageUrl(val) {
  if (!val) return true;
  const trimmed = String(val).trim();
  return /^https?:\/\/.+/i.test(trimmed) || /^\/(?!\/).+/.test(trimmed);
}

/**
 * Uploads a SuperAdmin image (JPG, PNG, WebP, GIF <= 10 MB) to POST /api/upload/image.
 */
export async function uploadSuperAdminImage(file) {
  if (!ACCEPTED_IMAGE_TYPES.includes((file?.type || '').toLowerCase())) {
    throw new Error('Only JPG, PNG, WebP, or GIF images are allowed.');
  }
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
    throw new Error(`Image size must be ${MAX_IMAGE_MB}MB or smaller.`);
  }
  const fd = new FormData();
  fd.append('image', file);
  const r = await fetch(`${API}/api/upload/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    body: fd,
  });
  const d = await r.json();
  if (!r.ok) {
    throw new Error(d.message || 'Image upload failed.');
  }
  return d.url || d.relativeUrl;
}

/**
 * Shared SuperAdmin image field supporting BOTH external URLs and local device upload.
 */
export default function ImageUploadField({
  label,
  value,
  onChange,
  uploading = false,
  onUploadFile,
  helperAction = null,
  helperText = null,
  placeholder = 'https://… or upload from device',
}) {
  const inputRef = useRef(null);
  const [previewBroken, setPreviewBroken] = useState(false);

  useEffect(() => {
    setPreviewBroken(false);
  }, [value]);

  return (
    <div className="sa-form-group" style={{ gridColumn: '1 / -1' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ margin: 0 }}>{label}</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {helperAction}
          {value && (
            <button
              type="button"
              className="sa-btn sa-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 11 }}
              onClick={() => onChange('')}
            >
              ✕ Remove
            </button>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file && onUploadFile) await onUploadFile(file);
            }}
          />
          <button
            type="button"
            className="sa-btn sa-btn-ghost"
            style={{ padding: '5px 12px', fontSize: 12, borderColor: 'rgba(108,99,255,0.45)', color: '#c4b5fd' }}
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? '⏳ Uploading…' : '📁 Upload from Device'}
          </button>
        </div>
      </div>
      <input
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <small style={{ color: 'var(--sa-muted)', fontSize: 11 }}>
        {helperText || `Paste any external image link (https://…) or click Upload from Device (JPG, PNG, WebP, GIF up to ${MAX_IMAGE_MB}MB).`}
      </small>
      {value && (
        <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 12 }}>
          {previewBroken ? (
            <span style={{ fontSize: 12, color: 'var(--sa-warning)' }}>
              ⚠️ Preview could not load — verify the image URL is publicly accessible.
            </span>
          ) : (
            <img
              src={value}
              alt={`${label} preview`}
              onError={() => setPreviewBroken(true)}
              style={{
                width: 140,
                height: 80,
                objectFit: 'cover',
                borderRadius: 8,
                border: '1px solid var(--sa-border)',
                background: 'rgba(255,255,255,0.03)',
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
