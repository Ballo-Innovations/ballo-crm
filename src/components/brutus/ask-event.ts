/** Opens Brutus from anywhere in the app and asks it a question (the dashboard briefing). */
export const BRUTUS_ASK = "brutus:ask";

export function askBrutus(question: string) {
  window.dispatchEvent(new CustomEvent<string>(BRUTUS_ASK, { detail: question }));
}
