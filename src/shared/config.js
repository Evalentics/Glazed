// Single place for limits and settings used by all Lambdas (NFR-9).
// Change a value here instead of editing function code.

module.exports = {
  // Category names: lowercase letters, digits and hyphens, 2 to 30 characters (FR-12).
  categoryPattern: /^[a-z0-9-]{2,30}$/,

  // Photo uploads: JPEG, PNG and WebP up to 10 MB (FR-14).
  photo: {
    maxBytes: 10 * 1024 * 1024,
    contentTypes: {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    },
  },

  // Branding assets: logo, favicon and hero image up to 1 MB (FR-25).
  asset: {
    maxBytes: 1 * 1024 * 1024,
    contentTypes: {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/svg+xml': 'svg',
    },
    kinds: ['logo', 'favicon', 'hero'],
  },

  // Generated image widths in pixels, both WebP (FR-21).
  images: {
    thumbWidth: 400,
    displayWidth: 1600,
  },

  // S3 key prefixes. Layout is described in REQUIREMENTS.md section 7.
  prefixes: {
    originals: 'originals/',
    display: 'display/',
    thumbs: 'thumbs/',
    branding: 'branding/',
  },

  // Files written by the app. They sit under site/ so CloudFront serves them from the site origin.
  files: {
    catalogue: 'site/catalogue.json',
    branding: 'site/branding.json',
  },

  // Cognito group names (FR-9).
  groups: {
    admin: 'admins',
    superAdmin: 'superadmins',
  },

  // Wait up to 30 seconds so a bulk upload causes one rebuild, not many (NFR-15).
  batchingWindowSeconds: 30,
};
