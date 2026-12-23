/** The files `watershed build` writes. docs/DATA.md describes every field. */

export interface Core {
  format: number;
  project: {
    id: string; name: string; description: string; commit: string; date: string; built: string;
    web: string; raw: string; repo: string; private?: boolean; fit: number; message?: string;
  };
  subsystems: { id: string; label: string; about: string; neutral: boolean }[];
  langs: string[];
  kinds: string[];
  linkKinds: string[];
  files: {
    path: string[]; group: number[]; kind: number[]; lang: number[]; lines: number[];
    code: number[]; comment: number[]; branches: number[]; level: number[]; relief: number[];
    linked: number[]; calls3d: number[]; change3d: number[];
  };
  owners: string[];
  funcKinds: string[];
  funcs: {
    name: string[]; owner: number[]; file: number[]; start: number[]; len: number[];
    kind: number[]; branches: number[]; plumbing: number[]; entry: Record<string, string>;
  };
  links: { a: number[]; b: number[]; kind: number[]; n: number[] };
  includes: { a: number[]; b: number[] };
  tours: Tour[];
}

export interface Tour {
  id: string; title: string; about: string;
  steps: { f: number; say: string; via?: number[]; jump?: boolean }[];
}

export interface Calls {
  format: number;
  count: number[]; target: number[]; line: number[]; how: number[]; ctrl: number[];
  slots: { n: string; k: number; t?: string; f?: number[] }[];
}

export interface History {
  format: number; first: number; months: number; commits: number;
  people: { name: string; commits: number; first: number; last: number; rest?: boolean }[];
  rows: { file: number[]; who: number[]; month: number[]; n: number[]; lines: number[] };
  together: { a: number[]; b: number[]; n: number[]; share: number[] };
}

export interface IndexFile {
  format: number;
  projects: { id: string; name: string; description: string; files: number; funcs: number;
              code: number; tours: number; commit: string; date: string }[];
}

/** How a call was found. */
export enum Kind { Direct, Indirect, Inferred, Reference, Message, External }
/** Where in its function a call sits. */
export const LOOP = 1, COND = 2, ERROR = 4, CLEANUP = 8;
/** Kinds of file. */
export const CODE = 0, TEST = 1, DOCS = 2, BUILD = 3, DATA = 4, PATCH = 5;
