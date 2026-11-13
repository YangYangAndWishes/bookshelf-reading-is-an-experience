import type { SpineDoc } from "./model";
export function prepareProject(text: string, options: {loadImage: (src: string) => Promise<HTMLImageElement>; drawDocument: (...args: any[]) => void}): Promise<{doc: SpineDoc; images: Map<string, HTMLImageElement>}>;
export function deserializeDoc(text: string): SpineDoc;
