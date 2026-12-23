const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config(); // Load environment variables

const algorithm = 'aes-256-cbc';
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY; // Must be 32 bytes (256 bits)
const IV_LENGTH = 16; // For AES, this is always 16 bytes

if (!ENCRYPTION_KEY || ENCRYPTION_KEY.length !== 64) { // 32 bytes = 64 hex chars
  console.error('Error: ENCRYPTION_KEY is not defined or not 32 bytes long (64 hex characters) in .env file.');
  process.exit(1); // Exit if key is missing or incorrect
}

// Convert hex string key to Buffer
const keyBuffer = Buffer.from(ENCRYPTION_KEY, 'hex');

const encrypt = (text) => {
  if (text === null || text === undefined) {
    return null;
  }
  const iv = crypto.randomBytes(IV_LENGTH); // Generate a random IV for each encryption
  const cipher = crypto.createCipheriv(algorithm, keyBuffer, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return iv.toString('hex') + ':' + encrypted; // Store IV with encrypted data
};

const decrypt = (text) => {
  if (!text) {
    return null;
  }
  const parts = text.split(':');
  if (parts.length !== 2) {
    console.warn('Invalid encrypted text format for decryption.');
    return null; // Handle malformed encrypted strings gracefully
  }
  const iv = Buffer.from(parts[0], 'hex');
  const encryptedText = parts[1];
  const decipher = crypto.createDecipheriv(algorithm, keyBuffer, iv);
  let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
};

const FIELD_PREFIX = 'enc:v1:';
const GCM_IV_LEN = 12;

/**
 * Encrypt sensitive text/message/secret fields with authenticated AES-256-GCM.
 * Idempotent: returns already-encrypted values untouched.
 */
const encryptField = (plainText) => {
  if (plainText === null || plainText === undefined || plainText === '') return plainText;
  const str = String(plainText);
  if (str.startsWith(FIELD_PREFIX)) return str;
  const iv = crypto.randomBytes(GCM_IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
  let encrypted = cipher.update(str, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return `${FIELD_PREFIX}${iv.toString('hex')}:${tag}:${encrypted}`;
};

/**
 * Decrypt sensitive text/message/secret fields. Backward-compatible with legacy plaintext.
 */
const decryptField = (value) => {
  if (value === null || value === undefined || typeof value !== 'string') return value;
  if (!value.startsWith(FIELD_PREFIX)) return value;
  const parts = value.slice(FIELD_PREFIX.length).split(':');
  if (parts.length !== 3) return value;
  try {
    const [ivHex, tagHex, cipherHex] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    let decrypted = decipher.update(cipherHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    return '[Encrypted data unavailable]';
  }
};

/**
 * Deterministic keyed HMAC-SHA256 blind index for searching encrypted PII fields.
 */
const blindIndex = (value) => {
  if (!value) return null;
  return crypto.createHmac('sha256', keyBuffer).update(String(value).trim().toLowerCase()).digest('hex');
};

module.exports = {
  encrypt,
  decrypt,
  encryptField,
  decryptField,
  blindIndex,
};