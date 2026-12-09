export const bufferToDataUrl = (logo, mimeType) => {
  if (!logo) return null;
  if (typeof logo === 'string') {
    return logo.startsWith('data:') ? logo : `data:${mimeType || 'image/png'};base64,${logo}`;
  }

  let bytes = null;
  if (Array.isArray(logo?.data)) {
    bytes = new Uint8Array(logo.data);
  } else if (Array.isArray(logo)) {
    bytes = new Uint8Array(logo);
  } else if (logo instanceof ArrayBuffer) {
    bytes = new Uint8Array(logo);
  } else if (ArrayBuffer.isView(logo)) {
    bytes = new Uint8Array(logo.buffer, logo.byteOffset, logo.byteLength);
  }

  if (!bytes || bytes.length === 0) return null;

  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${mimeType || 'image/png'};base64,${btoa(binary)}`;
};

export const getBusinessBranding = (profile) => {
  if (!profile) return null;

  return {
    name: profile.name,
    company_name: profile.company_name,
    company_logo: bufferToDataUrl(profile.company_logo, profile.logo_type),
    logo_type: profile.logo_type,
  };
};
