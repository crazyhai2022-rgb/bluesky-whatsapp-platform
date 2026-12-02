// One list of plan lines shared by the website pricing section, the in-app plan cards and the compare table,
// so a plan edited in Admin → Plans reads the same everywhere.
export const PLAN_LIMITS = [
  ['contacts', 'Contacts', true], ['campaigns_month', 'Campaigns Per Month', true], ['bot_replies', 'Bot Replies', true], ['flows', 'Bot Flows', true], ['team_members', 'Team Collaboration', true],
  ['projects', 'Projects', false], ['messages', 'Messages Per Month', false], ['templates', 'Templates', false],
];
/** [{ key, label, value }]: value -1 means unlimited. The last three are listed only when a plan caps them. */
export const planLines = (p) => PLAN_LIMITS.filter(([k, , always]) => { const v = p.limits?.[k]; return v !== undefined && v !== null && (always || v >= 0); }).map(([key, label]) => ({ key, label, value: p.limits[key] }));
