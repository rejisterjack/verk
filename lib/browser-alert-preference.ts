export const browserAlertChanged = "verk:browser-alert-preference";

export function browserAlertKey(userId: string) {
  return "verk:browser-alerts:" + userId;
}
