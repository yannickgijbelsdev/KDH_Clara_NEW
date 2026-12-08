// In-memory access token store. The long-lived session lives in an HttpOnly cookie
// that JavaScript can never read; this short-lived token is never persisted.
let accessToken = null;

export const getAuthToken = () => accessToken;

export const setAuthToken = (token) => {
  accessToken = token || null;
};
