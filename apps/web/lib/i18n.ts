"use client";
import { useSyncExternalStore } from "react";

export type Lang = "en" | "bn";

const KEY = "nh.lang";
const listeners = new Set<() => void>();

function read(): Lang {
  try {
    return localStorage.getItem(KEY) === "bn" ? "bn" : "en";
  } catch {
    return "en";
  }
}

export function setLang(l: Lang) {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* storage blocked: language just won't persist */
  }
  listeners.forEach((fn) => fn());
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    read,
    () => "en",
  );
}

const dict = {
  en: {
    lang: "বাংলা",
    // nav
    navInbox: "Inbox",
    navSources: "Sources",
    navSettings: "Settings",
    // auth
    login: "Log in",
    signup: "Create account",
    email: "Email",
    password: "Password (10+ characters)",
    haveAccount: "Already have an account? Log in",
    noAccount: "New here? Create an account",
    badCreds: "Wrong email or password.",
    emailTaken: "That email is already registered.",
    weakInput: "Check your email and use a password with 10+ characters.",
    tooMany: "Too many attempts. Try again in a few minutes.",
    signupOff: "Sign-ups are disabled on this server.",
    logout: "Log out",
    // inbox
    inbox: "Inbox",
    empty: "Nothing yet. Add a source and send your first notification.",
    markAll: "Mark all read",
    delete: "Delete",
    loadMore: "Load more",
    // sources
    sources: "Sources",
    addSource: "Add source",
    noSources: "No sources yet.",
    lastSeen: "last seen",
    never: "never",
    disable: "Pause",
    enable: "Resume",
    rotate: "New token",
    confirmDelete: "Delete this source and all its notifications?",
    sourceName: "Name",
    sourceType: "Type",
    create: "Create source",
    secretsTitle: "Save these now",
    secretsNote: "They are shown only once. Anyone with them can send notifications as this source.",
    ingestUrl: "Ingest URL",
    token: "Token",
    secret: "Secret",
    copy: "Copy",
    copied: "Copied",
    done: "Done",
    example: "Try it",
    monitorUrl: "URL to watch",
    monitorKind: "Watch for",
    kindRss: "New feed items",
    kindPage: "Page changes",
    monitorEvery: "Check every (minutes)",
    secretOptional: "Signing secret from Slack (optional)",
    type_generic: "Any script / webhook",
    type_github: "GitHub",
    type_telegram: "Telegram bot",
    type_slack: "Slack",
    type_gmail: "Gmail (Apps Script)",
    "type_url-monitor": "Website / RSS watcher",
    // settings
    settings: "Settings",
    pushTitle: "Notifications on this device",
    pushOff: "Turn on to get alerts even when this tab is closed.",
    pushOn: "Notifications are on for this device.",
    enableBtn: "Enable notifications",
    disableBtn: "Turn off",
    working: "Working…",
    unsupported: "This browser does not support push notifications.",
    iosHint: "On iPhone: tap Share, then “Add to Home Screen”, open the app from the Home Screen, then enable notifications here.",
    denied: "Notifications are blocked. Allow them in your browser/site settings, then reload.",
    errorGeneric: "Something went wrong. Try again.",
    notConfigured: "Web push is not configured on the server.",
    rules: "Rules",
    quietHours: "Quiet hours",
    quietHint: "No push during this window (still saved in your inbox). High-priority messages still come through.",
    from: "From",
    to: "To",
    save: "Save",
    keywordMute: "Mute keywords",
    keywordHint: "Comma separated. Matching notifications won't push.",
    add: "Add",
    muteSource: "Mute a source",
    noRules: "No rules.",
    devices: "Devices",
    remove: "Remove",
    ruleMute: "Muted",
    ruleKeyword: "Keywords",
    ruleQuiet: "Quiet hours",
  },
  bn: {
    lang: "English",
    navInbox: "ইনবক্স",
    navSources: "সোর্স",
    navSettings: "সেটিংস",
    login: "লগ ইন",
    signup: "অ্যাকাউন্ট খুলুন",
    email: "ইমেইল",
    password: "পাসওয়ার্ড (১০+ অক্ষর)",
    haveAccount: "অ্যাকাউন্ট আছে? লগ ইন করুন",
    noAccount: "নতুন? অ্যাকাউন্ট খুলুন",
    badCreds: "ইমেইল বা পাসওয়ার্ড ভুল।",
    emailTaken: "এই ইমেইল আগেই নিবন্ধিত।",
    weakInput: "ইমেইল দেখুন এবং ১০+ অক্ষরের পাসওয়ার্ড দিন।",
    tooMany: "অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।",
    signupOff: "এই সার্ভারে সাইন-আপ বন্ধ।",
    logout: "লগ আউট",
    inbox: "ইনবক্স",
    empty: "এখনো কিছু নেই। একটি সোর্স যোগ করে প্রথম নোটিফিকেশন পাঠান।",
    markAll: "সব পড়া হয়েছে",
    delete: "মুছুন",
    loadMore: "আরও দেখুন",
    sources: "সোর্স",
    addSource: "সোর্স যোগ করুন",
    noSources: "এখনো কোনো সোর্স নেই।",
    lastSeen: "সর্বশেষ",
    never: "কখনো না",
    disable: "বিরতি",
    enable: "চালু করুন",
    rotate: "নতুন টোকেন",
    confirmDelete: "এই সোর্স ও এর সব নোটিফিকেশন মুছবেন?",
    sourceName: "নাম",
    sourceType: "ধরন",
    create: "সোর্স তৈরি করুন",
    secretsTitle: "এখনই সংরক্ষণ করুন",
    secretsNote: "এগুলো শুধু একবারই দেখানো হয়। যার কাছে থাকবে সে এই সোর্স হিসেবে নোটিফিকেশন পাঠাতে পারবে।",
    ingestUrl: "ইনজেস্ট URL",
    token: "টোকেন",
    secret: "সিক্রেট",
    copy: "কপি",
    copied: "কপি হয়েছে",
    done: "হয়েছে",
    example: "চেষ্টা করুন",
    monitorUrl: "যে URL দেখবেন",
    monitorKind: "কী দেখবেন",
    kindRss: "ফিডে নতুন আইটেম",
    kindPage: "পেজ বদলালে",
    monitorEvery: "কত মিনিট পরপর দেখবেন",
    secretOptional: "Slack এর সাইনিং সিক্রেট (ঐচ্ছিক)",
    type_generic: "যেকোনো স্ক্রিপ্ট / ওয়েবহুক",
    type_github: "GitHub",
    type_telegram: "Telegram বট",
    type_slack: "Slack",
    type_gmail: "Gmail (Apps Script)",
    "type_url-monitor": "ওয়েবসাইট / RSS ওয়াচার",
    settings: "সেটিংস",
    pushTitle: "এই ডিভাইসে নোটিফিকেশন",
    pushOff: "ট্যাব বন্ধ থাকলেও অ্যালার্ট পেতে চালু করুন।",
    pushOn: "এই ডিভাইসে নোটিফিকেশন চালু আছে।",
    enableBtn: "নোটিফিকেশন চালু করুন",
    disableBtn: "বন্ধ করুন",
    working: "অপেক্ষা করুন…",
    unsupported: "এই ব্রাউজারে পুশ নোটিফিকেশন সাপোর্ট করে না।",
    iosHint: "আইফোনে: Share চাপুন, “Add to Home Screen” দিন, হোম স্ক্রিন থেকে অ্যাপ খুলুন, তারপর এখানে নোটিফিকেশন চালু করুন।",
    denied: "নোটিফিকেশন ব্লক করা আছে। ব্রাউজার/সাইট সেটিংসে অনুমতি দিয়ে রিলোড করুন।",
    errorGeneric: "কিছু ভুল হয়েছে। আবার চেষ্টা করুন।",
    notConfigured: "সার্ভারে ওয়েব পুশ কনফিগার করা নেই।",
    rules: "নিয়ম",
    quietHours: "শান্ত সময়",
    quietHint: "এই সময়ে পুশ আসবে না (ইনবক্সে জমা থাকবে)। জরুরি মেসেজ তবুও আসবে।",
    from: "শুরু",
    to: "শেষ",
    save: "সংরক্ষণ",
    keywordMute: "কীওয়ার্ড মিউট",
    keywordHint: "কমা দিয়ে লিখুন। মিললে পুশ আসবে না।",
    add: "যোগ করুন",
    muteSource: "সোর্স মিউট করুন",
    noRules: "কোনো নিয়ম নেই।",
    devices: "ডিভাইস",
    remove: "সরান",
    ruleMute: "মিউটেড",
    ruleKeyword: "কীওয়ার্ড",
    ruleQuiet: "শান্ত সময়",
  },
} as const;

export type Key = keyof (typeof dict)["en"];

export function useT() {
  const lang = useLang();
  return { lang, t: (k: Key) => dict[lang][k] as string };
}
