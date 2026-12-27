/** The browser preview only (never shipped): localStorage stands in for the phone. */
export const readFile = (name: string) => localStorage.getItem(`jk/${name}`);
export const writeFile = (name: string, text: string) => localStorage.setItem(`jk/${name}`, text);
export const removeFile = (name: string) => localStorage.removeItem(`jk/${name}`);
export const secretGet = async (key: string) => localStorage.getItem(key);
export const secretSet = async (key: string, value: string | null) => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); };
