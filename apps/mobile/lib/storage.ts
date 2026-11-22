import * as SecureStore from "expo-secure-store";

/** Everything sensitive lives in the OS keystore (Android Keystore / iOS Keychain), never AsyncStorage. */
const K = { token: "nh.session", deviceId: "nh.deviceId", pub: "nh.e2ee.pub", priv: "nh.e2ee.priv", e2ee: "nh.e2ee.on", alarm: "nh.alarm.on", email: "nh.email", pushOff: "nh.push.off" } as const;

export const storage = {
  getToken: () => SecureStore.getItemAsync(K.token),
  setToken: (t: string) => SecureStore.setItemAsync(K.token, t),
  clearToken: () => SecureStore.deleteItemAsync(K.token),

  getDeviceId: () => SecureStore.getItemAsync(K.deviceId),
  setDeviceId: (id: string) => SecureStore.setItemAsync(K.deviceId, id),
  clearDeviceId: () => SecureStore.deleteItemAsync(K.deviceId),

  getKeyPair: async () => {
    const [publicKey, privateKey] = await Promise.all([SecureStore.getItemAsync(K.pub), SecureStore.getItemAsync(K.priv)]);
    return publicKey && privateKey ? { publicKey, privateKey } : null;
  },
  setKeyPair: async (kp: { publicKey: string; privateKey: string }) => {
    await SecureStore.setItemAsync(K.pub, kp.publicKey);
    await SecureStore.setItemAsync(K.priv, kp.privateKey);
  },

  isE2eeOn: async () => (await SecureStore.getItemAsync(K.e2ee)) === "1",
  setE2ee: (on: boolean) => SecureStore.setItemAsync(K.e2ee, on ? "1" : "0"),

  /** The user tapped "Turn off" on purpose: do not silently re-enable push at the next app start. */
  isPushOff: async () => (await SecureStore.getItemAsync(K.pushOff)) === "1",
  setPushOff: (off: boolean) => SecureStore.setItemAsync(K.pushOff, off ? "1" : "0"),

  /** Email of the signed-in account, kept only to show it in Settings > Profile when offline. Never the password. */
  getEmail: () => SecureStore.getItemAsync(K.email),
  setEmail: (e: string) => SecureStore.setItemAsync(K.email, e),
  clearEmail: () => SecureStore.deleteItemAsync(K.email),

  /** Lunch alarm switch (Settings). On unless the user turned it off. */
  isAlarmOn: async () => (await SecureStore.getItemAsync(K.alarm)) !== "0",
  setAlarmOn: (on: boolean) => SecureStore.setItemAsync(K.alarm, on ? "1" : "0"),
};
