/**
 * check_node_guide.ts: does an answer's program get the right SeeC steps (npm run check-node-guide)?
 *   1. Every guide card's program (known to work) must give steps.
 *   2. C written the way an AI writes it must give steps with the nodes listed here.
 *   3. Features without a node must be named instead, from the question or from the code.
 *      "Build on canvas" must place nodes for 1 and 2, and none for 3.
 *   4. A program the nodes would change must give neither.
 */
import { readFileSync } from 'node:fs';
import { generateCCode } from '../../src/services/codeGenerator';
import { buildNodeGuide, canvasFor, withoutWiring } from '../../src/services/nodeGuide';

const answer = (code: string) => `Here is how.\n\n\`\`\`c\n${code}\n\`\`\`\nDone.`;
const program = (body: string, top = '') => `#include <stdio.h>\n${top}\nint main() {\n${body}\nreturn 0;\n}`;
const failures: string[] = [];
const check = (name: string, ok: boolean, got: unknown) => { if (!ok) failures.push(`${name}: ${JSON.stringify(got)?.slice(0, 400)}`); };

let cards = 0;
for (const line of readFileSync('rag/dataset_guide_cards.jsonl', 'utf8').split('\n').filter(Boolean)) {
  const card = JSON.parse(line);
  if (!card.code) continue;
  cards++;
  const got = buildNodeGuide('', answer(card.code));
  check(`card ${card.id}`, Boolean(got?.steps.length), got);
  const flow = canvasFor(answer(card.code));
  // Written back as C from the canvas, it must give the same steps.
  const again = flow && buildNodeGuide('', answer(generateCCode(flow.nodes, flow.edges)));
  check(`canvas for card ${card.id}`, JSON.stringify(again?.steps) === JSON.stringify(got?.steps), again);
}

const BUILDABLE: [string, string, string[]][] = [
  ['if', program('int age = 18; // the age\nif (age >= 18) {\nprintf("Adult\\n");\n}'), ['Include', 'Main', 'Variable', 'If', 'Printf', 'Return']],
  ['array without a size', program('int a[] = {4, 5, 6};\na[1] = 99;\nprintf("%d\\n", a[1]);'), ['Array', 'Array Access']],
  ['text without a size', program('char name[] = "Ada";\nprintf("%s\\n", name);'), ['Array']],
  ['function after main', '#include <stdio.h>\n\nint add(int a, int b);\n\nint main(void) {\n  int s = add(2, 3);\n  printf("%d\\n", s);\n  return 0;\n}\n\nint add(int a, int b) {\n  return a + b;\n}', ['Define Func', 'Main', 'Return × 2']],
  ['loop on one line', program('for (int i = 0; i < 3; i++) printf("%d\\n", i);'), ['For', 'Printf']],
  ['unlisted type', program('unsigned int big = 7;\nprintf("%u\\n", big);'), ['Literal']],
  ['comment in text', program('printf("a // b\\n"); /* note */'), ['Printf']],
  ['pointer', program('int x = 5;\nint *p = &x;\n*p = 10;\nprintf("%d\\n", x);'), ['Variable × 2', 'Assign']],
];
for (const [name, code, nodes] of BUILDABLE) {
  const got = buildNodeGuide('how do I do this', answer(code));
  check(name, Boolean(got?.steps.length) && nodes.every(n => got!.needed.includes(n)), got);
  check(`canvas for ${name}`, Boolean(canvasFor(answer(code))?.nodes.length), 'no nodes');
}

const MISSING: [string, string, string][] = [
  ['what is an enum', 'An enum names whole numbers.', 'enums'],
  ['how do I name the days of the week', answer(program('enum Day d = MON;\nprintf("%d", d);', 'enum Day { MON, TUE };')), 'enums'],
  ['how do I write text to a file in C', 'Use fopen.', 'files'],
  ['save my list', answer(program('FILE *f = fopen("a.txt", "w");\nfclose(f);')), 'files'],
  ['what is typedef', '', 'typedef'], ['explain unions', '', 'unions'], ['what does argv mean', '', 'command-line arguments'],
  ['what is a function pointer', '', 'function pointers'], ['is goto bad', '', 'goto'], ['what does #ifdef do', '', 'conditional compilation'],
];
for (const [question, text, name] of MISSING) {
  const got = buildNodeGuide(question, text);
  check(question, got?.missing.includes(name) === true && !got.steps.length, got);
  check(`no canvas: ${question}`, canvasFor(text) === null, 'placed nodes');
}

const own = program('int x = 5;\nprintf("%d\\n", x);');
const NOTHING: [string, string, string?][] = [
  ['why does this print 5', answer(own), own], ['what is a loop', 'A loop repeats code.'], ['a snippet', answer('int x = 5;')],
  ['how do I save my SeeC project file', 'Press Save Project.'],
];
for (const [question, text, code] of NOTHING) check(question, buildNodeGuide(question, text, code) === null, buildNodeGuide(question, text, code));
check('a word in a text is no feature', buildNodeGuide('print a word', answer(program('printf("enum union\\n");')))?.missing.length === 0, 'flagged');

const cleaned = withoutWiring('In SeeC, you use an `If` node to run code only sometimes. To do this, connect the `Next` of `If` to `Printf`.\n\n1. **Drag If:** Connect its Body handle.\n2. **Condition:** It must be true.\n\n```c\n// connect Next node\n```\nThe next line prints 5.');
check('wiring sentences', cleaned === 'In SeeC, you use an `If` node to run code only sometimes.\n\n2. **Condition:** It must be true.\n\n```c\n// connect Next node\n```\nThe next line prints 5.', cleaned);

check('empty heading', withoutWiring('Use If.\n\n### Step-by-Step Breakdown:\n1. Connect the Done node.\n\n### Code:\n```c\nint x;\n```') === 'Use If.\n\n### Code:\n```c\nint x;\n```', withoutWiring('Use If.\n\n### Step-by-Step Breakdown:\n1. Connect the Done node.\n\n### Code:\n```c\nint x;\n```'));

if (failures.length) { console.error(`${failures.length} problem(s):\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log(`ok: steps for ${cards} card programs and ${BUILDABLE.length} others; ${MISSING.length} questions without a node named`);
