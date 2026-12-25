import { del, get, set } from 'idb-keyval';
export const kvGet = <T,>(k: string) => get<T>(`genesis/${k}`);
export const kvSet = (k: string, v: unknown) => set(`genesis/${k}`, v);
export const kvDel = (k: string) => del(`genesis/${k}`);
