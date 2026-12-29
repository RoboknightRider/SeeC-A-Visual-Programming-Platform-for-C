/**
 * SeeC user study: makes the Google Form and, afterwards, a results sheet.
 *
 *   1. Go to https://script.google.com, choose New project, and paste this whole file in.
 *   2. Pick createForm in the bar at the top and press Run. The link appears in the log.
 *   3. After people have answered, pick makeResults and press Run.
 */

const DIFFICULTY = ['1 = Very difficult', '2 = Difficult', '3 = Neutral', '4 = Easy', '5 = Very easy'];
const SCALE = ['1', '2', '3', '4', '5'];
const SCALE_HELP = '1 = Strongly Disagree, 2 = Disagree, 3 = Neutral, 4 = Agree, 5 = Strongly Agree';

// Questions 1-8 and 19-21: pick one. Where a choice starts with "number =", that number is the value.
const CHOICES = {
  1: ['Current education level', ['1 = Primary / Elementary School (Grades 1–5)',
    '2 = Middle / Junior High School (Grades 6–8 / JSC equivalent)', '3 = High School (Grades 9–10 / SSC / O-Level equivalent)',
    '4 = Higher Secondary / College (Grades 11–12 / HSC / A-Level equivalent)', "5 = Undergraduate (University / Bachelor's)",
    '6 = Graduate / Postgraduate or Higher (MSc / PhD / etc.)', '7 = Self-learner / Working Professional / Other']],
  2: ['Prior C programming experience', ['1 = None (complete beginner)', '2 = Basic (variables, loops, if-else)',
    '3 = Intermediate (arrays, functions, pointers)', '4 = Advanced (structs, dynamic memory, data structures)']],
  3: ['Have you used a visual / node-based programming tool before (e.g., Scratch, Blockly, Unreal Blueprints)?',
    ['1 = Yes', '0 = No']],
  4: ['How many of the assigned tasks did you successfully complete with working output? (Out of 3)', ['0', '1', '2', '3']],
  5: ['How intuitive was finding and placing the right nodes on the canvas?', DIFFICULTY],
  6: ['How easy was it to wire/connect ports between nodes without making mistakes?', DIFFICULTY],
  7: ["How many times did you hit a compile/wiring error that you couldn't figure out on your own?",
    ['0 = 0 times', '1 = 1 time', '2 = 2–3 times', '3 = 4 or more times']],
  8: ['How fast did SeeC feel overall (canvas dragging, compiling, running, and AI responses)?',
    ['1 = Very slow', '2 = Slightly slow', '3 = Acceptable', '4 = Fast', '5 = Very fast / Smooth']],
  19: ['Did the step-by-step guide card (tutorial) help you learn?', ['1 = Yes', '0 = No']],
  20: ['Which feature of SeeC was the MOST useful to you?', ['Node-based visual canvas', 'Live generated C code view',
    'Step-by-step visual debugger (GDB)', 'Interactive tutorials & validation', 'AI Guide Card tutor']],
  21: ['What was the BIGGEST friction point across the whole app?', ['Finding the right node',
    'Connecting / wiring ports correctly', 'Understanding error messages or debugger output',
    "Understanding the AI tutor's instructions", 'App or AI response speed', 'No major friction']],
};

// Questions 9-18, 26 and 27, from 1 to 5.
const GRIDS = {
  'Canvas & Visual Programming': [
    '9. The layout and design of the SeeC interface felt clean and easy to navigate.',
    '10. Seeing C code represented as visual nodes made program structure easier to understand.',
    '11. The generated C code view helped me connect the visual blocks to real C syntax.'],
  'Debugging & Tutorials': [
    '12. The step-by-step visual debugger (GDB) made it easier to trace execution and spot bugs.',
    '13. The interactive tutorials / validation feedback kept me on the right track while building.'],
  'AI Tutor': [
    '14. The AI Guide Card tutor gave clear, accurate instructions that matched the real SeeC nodes.',
    '15. The AI tutor helped me understand why the C logic works, not just what to connect.'],
  'Learning Impact & Overall Value': [
    '16. Using SeeC made me feel more confident about writing C programs.',
    '17. I would prefer SeeC over reading a plain textbook/website when learning a new C topic.',
    '18. Overall, I am satisfied with SeeC as a complete learning environment.',
    '26. SeeC helped me understand basic C concepts such as variables, conditions and loops.',
    '27. The step-by-step tutorial showed me what to do next without needing a teacher.'],
};

const RECOMMEND = '22. How likely are you to recommend SeeC to a classmate who is new to C programming?';

// Optional long answers.
const WRITTEN = {
  23: 'Errors or Bugs Faced: Did you encounter any bugs, crashes, weird visual glitches, or wrong AI answers? '
    + 'If yes, briefly describe what happened (or what you clicked right before it).',
  24: 'Suggestions for Improvement: What is one thing you would add, remove, or change to make SeeC easier or better to use?',
  25: 'General Opinion / Comments: Any other thoughts about your experience using SeeC today?',
};

function createForm() {
  const saved = PropertiesService.getScriptProperties();
  if (!saved.getProperty('yesNoForm')) saved.setProperty('yesNoForm', build_().getId());
  const form = FormApp.openById(saved.getProperty('yesNoForm'));
  Logger.log(`Send this link: ${form.getPublishedUrl()}\nEdit it here:   ${form.getEditUrl()}`);
}

/** Lets createForm make a new form. The old one and its answers stay in Google Drive. */
function forgetForm() {
  PropertiesService.getScriptProperties().deleteAllProperties();
}

function build_() {
  const form = FormApp.create('SeeC: your experience', true)
    .setTitle('SeeC: your experience')
    .setCollectEmail(false)
    .setProgressBar(true)
    .setShowLinkToRespondAgain(false);

  form.addSectionHeaderItem().setTitle('Section A: Background');
  [1, 2, 3].forEach((n) => choice_(form, n));
  page_(form, 'Section B: Whole-Platform Usage & Performance');
  [4, 5, 6, 7, 8].forEach((n) => choice_(form, n));
  page_(form, 'Section C: Overall SeeC Experience Ratings').setHelpText(SCALE_HELP);
  for (const [name, rows] of Object.entries(GRIDS)) {
    form.addGridItem().setTitle(name).setRows(rows).setColumns(SCALE).setRequired(true);
  }
  page_(form, 'Section D: Quick Picks & Overall Verdict');
  [19, 20, 21].forEach((n) => choice_(form, n));
  form.addScaleItem().setTitle(RECOMMEND).setBounds(0, 10).setLabels('Not at all likely', 'Extremely likely').setRequired(true);
  page_(form, 'Section E: Opinions, Suggestions & Error Reports (optional)');
  for (const [n, question] of Object.entries(WRITTEN)) form.addParagraphTextItem().setTitle(`${n}. ${question}`);
  return form;
}

function page_(form, title) {
  return form.addPageBreakItem().setTitle(title);
}

function choice_(form, n) {
  form.addMultipleChoiceItem().setTitle(`${n}. ${CHOICES[n][0]}`).setChoiceValues(CHOICES[n][1]).setRequired(true);
}

/** An Answers tab (one row a person) and a Summary tab. Run it as often as you like. */
function makeResults() {
  const id = PropertiesService.getScriptProperties().getProperty('yesNoForm');
  if (!id) throw new Error('Run createForm first.');
  const people = FormApp.openById(id).getResponses().map(values_);

  const numbers = Array.from({ length: 27 }, (_, i) => i + 1);
  const answers = [['Person', ...numbers.map((n) => `Q${n}`)],
    ...people.map((v, i) => [i + 1, ...numbers.map((n) => (n in v ? v[n] : ''))])];

  const summary = [['Result', 'People', 'Average', 'Percent choosing 4 or 5', 'Choice', 'Count', 'Percent']];
  const statements = Object.values(GRIDS).flat();
  for (const [name, rows] of Object.entries(GRIDS)) {
    const ids = rows.map((row) => parseInt(row, 10));
    const scores = people.map((v) => mean_(ids.filter((n) => n in v).map((n) => v[n]))).filter((s) => s !== '');
    summary.push([name, scores.length, mean_(scores), '', '', '', '']);
  }
  statements.forEach((row) => {
    const given = people.map((v) => v[parseInt(row, 10)]).filter((n) => n !== undefined);
    summary.push([row, given.length, mean_(given), percent_(given.filter((n) => n >= 4).length, given.length), '', '', '']);
  });
  const likely = people.map((v) => v[22]).filter((n) => n !== undefined);
  const nps = percent_(likely.filter((n) => n >= 9).length, likely.length) - percent_(likely.filter((n) => n <= 6).length, likely.length);
  summary.push([RECOMMEND, likely.length, mean_(likely), '', '', '', '']);
  summary.push(['Net Promoter Score (-100 to 100)', likely.length, likely.length ? nps : '', '', '', '', '']);
  for (const [n, [question, options]] of Object.entries(CHOICES)) {
    const given = people.map((v) => v[n]).filter((value) => value !== undefined);
    for (const option of options) {
      const count = given.filter((value) => value === value_(option)).length;
      summary.push([`${n}. ${question}`, given.length, '', '', option, count, percent_(count, given.length)]);
    }
  }

  const book = SpreadsheetApp.create('SeeC user study results');
  write_(book.getSheets()[0].setName('Summary'), summary);
  write_(book.insertSheet('Answers'), answers);
  Logger.log(`${people.length} people. Results: ${book.getUrl()}`);
}

/** A choice as a number where it has one ("2 = Basic" is 2), else its words. */
function value_(choice) {
  const number = parseInt(choice, 10);
  return Number.isNaN(number) ? choice : number;
}

/** One person's answers by question number. Skipped questions are left out. */
function values_(response) {
  const values = {};
  for (const answered of response.getItemResponses()) {
    const title = answered.getItem().getTitle();
    const answer = answered.getResponse();
    const rows = GRIDS[title];
    if (rows) {
      answer.forEach((n, i) => { if (n) values[parseInt(rows[i], 10)] = Number(n); });
    } else {
      const n = parseInt(title, 10);
      values[n] = n in WRITTEN ? answer : value_(answer);
    }
  }
  return values;
}

function mean_(numbers) {
  return numbers.length ? Math.round(100 * numbers.reduce((sum, n) => sum + n, 0) / numbers.length) / 100 : '';
}

function percent_(part, whole) {
  return whole ? Math.round(100 * part / whole) : '';
}

function write_(sheet, rows) {
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sheet.getRange(1, 1, 1, rows[0].length).setFontWeight('bold').setWrap(true);
  sheet.setFrozenRows(1);
}
