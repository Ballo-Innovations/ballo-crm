import type { Catalogue } from "../types";

/**
 * Bemba (Ichibemba). A first draft that no fluent speaker has read yet: keep `reviewed` false
 * until one has gone through every line. A line left out stays in English.
 */
export const bem: Catalogue = {
  code: "bem",
  name: "Bemba",
  nativeName: "Ichibemba",
  htmlLang: "bem",
  reviewed: false,
  messages: {
    // Menu
    Contracts: "Ifipangano",
    Payments: "Amalipilo",
    Communications: "Ukulanshanya",
    Settings: "Imitantikile",
    Sales: "Ukushitisha",
    Team: "Ibumba",
    "All contracts": "Ifipangano fyonse",
    Products: "Ifya kushitisha",
    Messages: "Amashiwi",
    // Shell
    "Skip to content": "Cilukila ku fyalembwa",
    "Open menu": "Isula ifya kusalapo",
    "Close menu": "Isala ifya kusalapo",
    "Sign out": "Fuma",
    "Search {a}, {b}, {c}…": "Fwaya {a}, {b}, {c}…",
    "{count} unread": "{count} ifishilabelengwa",
    Language: "Ululimi",
    "Draft translation, awaiting review": "Ukupilibula kwa kubalilapo, kucili kuleloleshiwa",
    "Your language was changed.": "Ululimi lwenu nalwalulwa.",
    // Roles
    "Read only": "Kubelenga fye",
    // Common buttons
    Save: "Sunga",
    "Save changes": "Sunga ifyalulwa",
    Saving: "Cilesunga",
    Cancel: "Leka",
    Delete: "Fumyapo",
    Remove: "Fumyapo",
    Close: "Isala",
    Open: "Isula",
    Done: "Capwa",
    Back: "Bwelela",
    Next: "Konkapo",
    Continue: "Twalilila",
    Skip: "Cilukapo",
    Add: "Lundapo",
    Edit: "Wamya",
    Create: "Panga",
    Send: "Tuma",
    Search: "Fwaya",
    Clear: "Fumyapo",
    "Clear search": "Fumyapo ifyo mulefwaya",
    Copy: "Kopa",
    View: "Mona",
    Confirm: "Sumina",
    Retry: "Esha na kabili",
    "Try again": "Esha na kabili",
    "Sign in": "Ingila",
    "Finish later": "Pwisha panuma",
    "Show older": "Langa ifya kale",
    Yes: "Ee",
    No: "Awe",
    // Page states
    Loading: "Lolela",
    "Nothing matches": "Tapali icasangwa",
    "Not available": "Tacilipo",
    "No messages yet": "Tapali amashiwi nomba",
  },
};
