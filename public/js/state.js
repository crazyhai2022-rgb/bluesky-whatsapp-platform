export const S = { user: null, brand: null, project: null, perms: [], role: null, status: null, projects: [] };
export const can = (p) => S.perms.includes(p);
export const navigate = (path) => { if (location.hash === '#' + path) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#' + path; };
export const hooks = { refreshStatus: () => {}, reloadProject: async () => {}, topExtra: null };
