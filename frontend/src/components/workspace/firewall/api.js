import axios from 'axios';

const BASE = `${process.env.REACT_APP_BACKEND_URL}/api`;

export const secApi = {
  servers: (siteIds) => axios.get(`${BASE}/security-center/servers`, { params: { site_ids: siteIds.join(',') } }).then(r => r.data),
  countries: () => axios.get(`${BASE}/firewall/countries`).then(r => r.data.countries || []),
  savePolicy: (body) => axios.put(`${BASE}/security-center/geo-policy`, body).then(r => r.data),
  exceptions: () => axios.get(`${BASE}/security-center/geo-exceptions`).then(r => r.data.exceptions || []),
  createException: (body) => axios.post(`${BASE}/security-center/geo-exceptions`, body).then(r => r.data),
  revokeException: (id) => axios.delete(`${BASE}/security-center/geo-exceptions/${id}`).then(r => r.data),
  users: (q) => axios.get(`${BASE}/security-center/users`, { params: { q } }).then(r => r.data.users || []),
  blocks: () => axios.get(`${BASE}/firewall/blocks`).then(r => r.data.blocks || []),
  block: (ip, reason, minutes) => axios.post(`${BASE}/firewall/blocks`, { ip, reason, duration_minutes: minutes || null }).then(r => r.data),
  unblock: (ip) => axios.delete(`${BASE}/firewall/blocks/${encodeURIComponent(ip)}`).then(r => r.data),
  report: (hours = 24) => axios.get(`${BASE}/security-center/report`, { params: { hours } }).then(r => r.data),
  audit: (params) => axios.get(`${BASE}/security-center/audit`, { params }).then(r => r.data.logs || []),
};

export const errMsg = (e, fallback = 'Something went wrong') => {
  const d = e?.response?.data?.detail;
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) return d.map(x => x.msg || x).join(', ');
  return fallback;
};

export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '—');
