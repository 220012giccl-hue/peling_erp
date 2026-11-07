// Screens that can be switched off per build. VITE_HR_ENABLED=0 hides the HR screens that still run on
// browser-only demo data (mockDB). Leaves stay on: they use the real server.
export const HR_ENABLED = import.meta.env.VITE_HR_ENABLED !== '0';

const HR_SCREENS = /^\/(hr|employees|attendance|shift-audit|payroll)(\/|$)|^\/employee\/(?!apply-leave(\/|$))/;

export const isHiddenScreen = (pathname) => !HR_ENABLED && HR_SCREENS.test(pathname);
