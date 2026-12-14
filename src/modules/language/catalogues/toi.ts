import type { Catalogue } from "../types";

/**
 * Tonga (Chitonga). A first draft that no fluent speaker has read yet: keep `reviewed` false
 * until one has gone through every line. A line left out stays in English.
 */
export const toi: Catalogue = {
  code: "toi",
  name: "Tonga",
  nativeName: "Chitonga",
  htmlLang: "toi",
  reviewed: false,
  messages: {
    // Menu
    Contracts: "Zizuminano",
    Payments: "Malipilo",
    Communications: "Kubandika",
    Sales: "Kusambala",
    Team: "Nkamu",
    "All contracts": "Zizuminano zyoonse",
    Products: "Zintu zisambalwa",
    Messages: "Milumbe",
    // Shell
    "Open menu": "Jalula menyu",
    "Close menu": "Jala menyu",
    "Sign out": "Zwa",
    "Search {a}, {b}, {c}…": "Yandaula {a}, {b}, {c}…",
    Language: "Mwaambo",
    "Draft translation, awaiting review": "Busanduluzi bwakusaanguna, bucilindila kulangwa",
    "Your language was changed.": "Mwaambo wanu wacincwa.",
    // Roles
    "Read only": "Kubala buyo",
    // Common buttons
    Save: "Yobola",
    "Save changes": "Yobola zyacincwa",
    Cancel: "Leka",
    Delete: "Gwisya",
    Remove: "Gwisya",
    Close: "Jala",
    Open: "Jalula",
    Done: "Kwamana",
    Back: "Jokela",
    Next: "Zumanana",
    Continue: "Zumanana",
    Skip: "Sotoka",
    Add: "Yungizya",
    Edit: "Bambulula",
    Create: "Panga",
    Send: "Tuma",
    Search: "Yandaula",
    View: "Bona",
    Confirm: "Simya",
    Retry: "Sola alimwi",
    "Try again": "Sola alimwi",
    "Sign in": "Njila",
    Yes: "Inzya",
    No: "Pe",
    // Page states
    Loading: "Lindila",
    "Nothing matches": "Taku cajanika",
    "Not available": "Tacijaniki",
    "No messages yet": "Taku milumbe lino",
  },
};
