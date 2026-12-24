/**
 * What a person writes for one guide card. Everything about SeeC itself (node names, field values,
 * handles) is NOT written here: build_guide_cards.ts derives it from `code` with SeeC's own parser.
 */
export interface CardSource {
  id: string;
  category: 'node' | 'library' | 'recipe' | 'boundary';
  difficulty: 'beginner' | 'intermediate';
  title: string;
  /** Ways a learner may ask for it. The first one is the training/user message. */
  asks: string[];
  goal: string;
  /** A whole C program, or only main's statements (then stdio.h, main and return 0 are added). */
  code: string;
  stdin?: string;
  /** What the program must print. A RegExp when the output changes from run to run. */
  output: string | RegExp;
  why: string;
  tip: string;
  /** node cards: the node type(s) this card teaches; the program must use them. */
  teaches?: string[];
}

/** A card about using the app: no program, but every **bold** name must exist in the app's source. */
export interface AppCardSource {
  id: string;
  title: string;
  asks: string[];
  goal: string;
  steps: string[];
  why: string;
  tip: string;
}
