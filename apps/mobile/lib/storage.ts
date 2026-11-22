import * as SecureStore from "expo-secure-store";

/** Everything sensitive lives in the OS keystore (Android Keystore / iOS Keychain), never AsyncStorage. */
const K = { token: "nh.session", deviceId: "nh.deviceId", pub: "nh.e2ee.pub", priv: "nh.e2ee.priv", e2ee: "nh.e2ee.on", alarm: "nh.alarm.on" } as const;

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

  /** Lunch alarm switch (Settings). On unless the user turned it off. */
  isAlarmOn: async () => (await SecureStore.getItemAsync(K.alarm)) !== "0",
  setAlarmOn: (on: boolean) => SecureStore.setItemAsync(K.alarm, on ? "1" : "0"),
};
