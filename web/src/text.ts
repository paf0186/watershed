/** Numbers and counted things, in words. */
export const count = (n: number) => n.toLocaleString("en-US");
/** "1 file", "2 files". */
export const many = (n: number, one: string, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;
