export const store = {
  get token() { return localStorage.getItem('bsa.token'); },
  set token(v) { v ? localStorage.setItem('bsa.token', v) : localStorage.removeItem('bsa.token'); },
  get projectId() { return localStorage.getItem('bsa.project'); },
  set projectId(v) { v ? localStorage.setItem('bsa.project', v) : localStorage.removeItem('bsa.project'); },
};

export class ApiError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(method, url, body, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (store.token) headers.Authorization = `Bearer ${store.token}`;
  if (store.projectId && !opts.noProject) headers['X-Project-Id'] = store.projectId;
  let res;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !opts.silent401) onUnauthorized();
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`, data.details);
  }
  return data;
}
export const get = (u, o) => api('GET', u, undefined, o);
export const post = (u, b = {}, o) => api('POST', u, b, o);
export const put = (u, b = {}, o) => api('PUT', u, b, o);
export const del = (u, b = {}, o) => api('DELETE', u, b, o);

/** Read a File as base64 and upload; returns {url}. */
export function uploadFile(file, { purpose = 'media', projectId } = {}) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error('Could not read the file'));
    r.onload = () => post('/api/uploads', { filename: file.name, mime: file.type, data: String(r.result).split(',')[1], purpose, projectId: projectId ?? (purpose === 'brand' ? undefined : store.projectId || undefined) }, { noProject: true }).then(resolve, reject);
    r.readAsDataURL(file);
  });
}
