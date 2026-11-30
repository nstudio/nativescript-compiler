export interface TextNodeLike {
  readonly nodeType: 3;
  data: string;
  text: string;
}

class TextNodeImpl implements TextNodeLike {
  readonly nodeType = 3 as const;
  #data: string;
  constructor(text: string) {
    this.#data = text;
  }
  get data(): string {
    return this.#data;
  }
  set data(value: string) {
    this.#data = value;
  }
  get text(): string {
    return this.#data;
  }
  set text(value: string) {
    this.#data = value;
  }
}

export function createTextNode(text: string): TextNodeLike {
  return new TextNodeImpl(text);
}
