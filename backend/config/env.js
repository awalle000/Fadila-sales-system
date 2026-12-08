const WEAK_SECRETS = new Set([
  'secret',
  'jwt_secret',
  'changeme',
  'default',
  'password',
  'your-secret-key',
  'your_jwt_secret',
  '123456'
]);

/**
 * Validate JWT_SECRET presence and minimum strength without logging its value.
 */
export const validateJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  const isProd = process.env.NODE_ENV === 'production';

  if (!secret || typeof secret !== 'string' || secret.trim().length === 0) {
    throw new Error('JWT_SECRET environment variable is required and must not be empty.');
  }

  const normalized = secret.trim().toLowerCase();
  if (WEAK_SECRETS.has(normalized)) {
    throw new Error('JWT_SECRET is using an insecure placeholder value.');
  }

  if (isProd && secret.trim().length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long in production.');
  }

  if (!isProd && secret.trim().length < 8) {
    throw new Error('JWT_SECRET must be at least 8 characters long.');
  }

  return secret;
};

export const getJwtSecret = () => validateJwtSecret();
