import type { CardSource } from './types';
const r = String.raw;

/** One card for every node in SeeC's palette, plus the core ideas they carry. */
export const NODE_CARDS: CardSource[] = [
  { id: 'node-include', category: 'node', difficulty: 'beginner', teaches: ['include'], title: 'Include node: use a C library',
    asks: ['How do I use the Include node?', 'What does #include <stdio.h> do?', 'Which headers can I pick in the Include node?', 'How do I add a library?'],
    goal: 'The Include node makes a C library available to your program. A library is a set of ready-made functions: `stdio.h` holds printf and scanf, `math.h` holds sqrt, and so on.',
    code: r`#include <stdio.h>
#include <math.h>
int main() {
    printf("%.1f\n", sqrt(25));
    return 0;
}`, output: '5.0\n',
    why: 'The compiler reads your program from top to bottom and must know a function before you call it. `#include <stdio.h>` tells it about printf, and `#include <math.h>` tells it about sqrt. An Include node has no Prev or Next handle: you only place it on the canvas, and SeeC writes it at the top of the C code.',
    tip: 'The Library dropdown offers stdio.h, stdlib.h, string.h, math.h, ctype.h, time.h, stdbool.h and limits.h. If you see "implicit declaration of function", the header for that function is missing.' },
  { id: 'node-define', category: 'node', difficulty: 'beginner', teaches: ['define'], title: 'Define node: a named constant',
    asks: ['How do I use the Define node?', 'How do I make a constant in SeeC?', 'What does #define do?', 'How do I create a fixed value that never changes?'],
    goal: 'The Define node gives a name to a fixed value. You write the value once and use its name everywhere.',
    code: r`#include <stdio.h>
#define MAX 3
int main() {
    printf("You have %d tries\n", MAX);
    return 0;
}`, output: 'You have 3 tries\n',
    why: 'Before compiling, C replaces every `MAX` in your code with `3`. It is a text replacement, not a variable, so it has no type and cannot be changed while the program runs. To use a different limit later, you edit one node instead of hunting through the program.',
    tip: 'Do not type `=` or `;` in the Value box. `#define MAX 3;` would paste the semicolon into the middle of your code and cause a confusing error.' },
  { id: 'node-main', category: 'node', difficulty: 'beginner', teaches: ['main'], title: 'Main node: where the program starts',
    asks: ['What does the Main node do?', 'Where does a SeeC program start?', 'Do I need the Main node?', 'What is int main?'],
    goal: 'The Main node is the starting point. When you press Run, C begins at main and follows its Next handle.',
    code: r`printf("Start here\n");`, output: 'Start here\n',
    why: 'Every C program has exactly one `main` function. SeeC writes `int main() { }` for you and puts every node chained from Main inside the braces, in order. `return 0;` tells the computer that the program finished without problems.',
    tip: 'A node that is not connected to Main, directly or through other nodes, is not part of the program. If a node seems to do nothing, follow the wires back to Main.' },
  { id: 'node-globals', category: 'node', difficulty: 'intermediate', teaches: ['globals'], title: 'Global Scope node: variables every function can use',
    asks: ['How do I use the Global Scope node?', 'How do I make a global variable?', 'How can two functions share one variable?', 'What is global scope?'],
    goal: 'The Global Scope node holds variables that belong to the whole program, so main and your own functions can all use them.',
    code: r`#include <stdio.h>
int score = 0;
void addPoint() {
    score += 1;
}
int main() {
    addPoint();
    addPoint();
    printf("Score: %d\n", score);
    return 0;
}`, output: 'Score: 2\n',
    why: 'A variable made inside a function exists only there. Chaining the Variable node from the Declarations handle of Global Scope writes it above all functions, so `addPoint` changes the same `score` that main prints.',
    tip: 'Use globals sparingly. When any function can change a value, it is harder to find out which one broke it. Passing values as parameters is usually clearer.' },
  { id: 'node-if', category: 'node', difficulty: 'beginner', teaches: ['if'], title: 'If node: run something only when a condition is true',
    asks: ['How do I use the If node?', 'How do I run Printf only when a condition is true?', 'How do I check if age is 18 or more?', 'How do I make a decision in SeeC?'],
    goal: 'The If node runs the nodes in its Body only when its condition is true. Here it prints a message when the age is 18 or more.',
    code: r`int age = 20;
if (age >= 18) {
    printf("You can vote\n");
}
printf("Done\n");`, output: 'You can vote\nDone\n',
    why: 'C works out the condition first. `age >= 18` is true for 20, so the Body runs. After that the program carries on from the Next handle, whether or not the Body ran. That is why "Done" is always printed.',
    tip: 'Connect the optional part to Body and the part that must always run to Next. Compare with `==`, not `=`: `if (age = 18)` stores 18 and is always true.' },
  { id: 'node-else', category: 'node', difficulty: 'beginner', teaches: ['else'], title: 'Else node: what to do when the condition is false',
    asks: ['How do I use the Else node?', 'How do I run something when the condition is false?', 'How do I make an if else in SeeC?', 'How do I connect Else to If?'],
    goal: 'The Else node holds the nodes that run when the If condition is false, so exactly one of the two paths runs.',
    code: r`int marks = 35;
if (marks >= 40) {
    printf("Pass\n");
} else {
    printf("Fail\n");
}`, output: 'Fail\n',
    why: 'C checks `marks >= 40` once. 35 is not enough, so the If Body is skipped and the Else Body runs. Else needs no condition, because it means "in every other case".',
    tip: 'Else must be wired from the Next handle of an If or Else If node. If you connect it from the Body handle, or put another node in between, the C code will not compile.' },
  { id: 'node-else-if', category: 'node', difficulty: 'beginner', teaches: ['else-if'], title: 'Else If node: check several conditions in order',
    asks: ['How do I use the Else If node?', 'How do I check more than two conditions?', 'How do I chain If, Else If and Else?', 'How do I test another condition when the first is false?'],
    goal: 'The Else If node tests another condition when the ones before it were false. This program says whether a number is positive, negative or zero.',
    code: r`int n = -4;
if (n > 0) {
    printf("Positive\n");
} else if (n < 0) {
    printf("Negative\n");
} else {
    printf("Zero\n");
}`, output: 'Negative\n',
    why: 'C checks the conditions from top to bottom and runs only the first one that is true. For -4, `n > 0` is false, `n < 0` is true, so "Negative" is printed and Else is skipped.',
    tip: 'Chain them with Next: If → Else If → Else. Put the strictest condition first, because later ones are not even looked at once one is true.' },
  { id: 'node-while', category: 'node', difficulty: 'beginner', teaches: ['while'], title: 'While node: repeat while a condition is true',
    asks: ['How do I use the While node?', 'How do I repeat something while a condition is true?', 'How do I make a while loop?', 'How do I loop when I do not know how many times?'],
    goal: 'The While node repeats its Body as long as its condition stays true. This one counts down from 3.',
    code: r`int n = 3;
while (n > 0) {
    printf("%d\n", n);
    n -= 1;
}
printf("Go!\n");`, output: '3\n2\n1\nGo!\n',
    why: 'C checks `n > 0` before every round. The Body prints n and then lowers it by 1. When n reaches 0 the condition is false, the loop ends and the program continues from the Next handle.',
    tip: 'Something in the Body must change the condition. Without the Math node, n would stay 3 forever. If a program never stops, press Stop and look for the missing change.' },
  { id: 'node-do-while', category: 'node', difficulty: 'beginner', teaches: ['do-while'], title: 'Do-While node: run once, then repeat if needed',
    asks: ['How do I use the Do-While node?', 'How do I make a loop that runs at least once?', 'What is the difference between while and do-while?', 'How do I check the condition after the body?'],
    goal: 'The Do-While node runs its Body first and checks the condition afterwards, so the Body always runs at least once.',
    code: r`int n = 10;
do {
    printf("n is %d\n", n);
    n += 1;
} while (n < 5);`, output: 'n is 10\n',
    why: 'n is 10, so `n < 5` is false from the start. A While node would print nothing. Do-While prints once, because it looks at the condition only after the Body has run.',
    tip: 'Choose Do-While for menus and for asking the user something, where you need one round before there is anything to check. Otherwise use While.' },
  { id: 'node-for', category: 'node', difficulty: 'beginner', teaches: ['for'], title: 'For node: repeat a set number of times',
    asks: ['How do I use the For node?', 'How do I print the numbers 1 to 5?', 'How do I repeat something 10 times?', 'What do Init, Condition and Increment mean?'],
    goal: 'The For node repeats its Body a known number of times. This one prints the numbers 1 to 5.',
    code: r`for (int i = 1; i <= 5; i++) {
    printf("%d\n", i);
}`, output: '1\n2\n3\n4\n5\n',
    why: 'Init runs once and creates the counter. Before each round C checks Condition; if it is true, the Body runs, then Increment adds 1. When i becomes 6 the condition is false and the loop ends.',
    tip: '`i <= 5` starting at 1 gives 5 rounds, and so does `i < 5` starting at 0. Mixing them gives one round too many. For arrays, start at 0 and use `<`.' },
  { id: 'node-switch-case', category: 'node', difficulty: 'beginner', teaches: ['switch', 'case'], title: 'Switch and Case nodes: choose by value',
    asks: ['How do I use the Switch and Case nodes?', 'How do I make a menu with switch?', 'How do I add a default case?', 'How do I choose between fixed options?'],
    goal: 'The Switch node looks at one value and jumps to the Case node with the same value. It is a tidy way to handle menus and codes.',
    code: r`int day = 2;
switch (day) {
    case 1:
        printf("Monday\n");
        break;
    case 2:
        printf("Tuesday\n");
        break;
    default:
        printf("Another day\n");
}`, output: 'Tuesday\n',
    why: '`day` is 2, so C jumps to `case 2`, prints "Tuesday" and Break leaves the Switch. A Case node with an empty Value becomes `default:`, which runs when no other case matches.',
    tip: 'End every case with a Break node. Without it C keeps going into the next case and prints that too. This is called fall-through.' },
  { id: 'node-break', category: 'node', difficulty: 'beginner', teaches: ['break'], title: 'Break node: leave a loop early',
    asks: ['How do I use the Break node?', 'How do I stop a loop early?', 'How do I exit a loop?', 'What does break do?'],
    goal: 'The Break node ends the loop it is in at once. This loop could count to 10 but stops at 4.',
    code: r`for (int i = 1; i <= 10; i++) {
    if (i == 4) {
        break;
    }
    printf("%d\n", i);
}
printf("Stopped\n");`, output: '1\n2\n3\nStopped\n',
    why: 'When i is 4 the If Body runs Break. C leaves the For loop immediately, so 4 is not printed, and continues with the node on the loop’s Next handle.',
    tip: 'Break leaves only the innermost loop or switch. Inside two loops, the outer one keeps running.' },
  { id: 'node-continue', category: 'node', difficulty: 'beginner', teaches: ['continue'], title: 'Continue node: skip the rest of this round',
    asks: ['How do I use the Continue node?', 'How do I skip one round of a loop?', 'How do I skip even numbers in a loop?', 'What is the difference between break and continue?'],
    goal: 'The Continue node skips what is left of the current round and starts the next one. This loop prints only odd numbers.',
    code: r`for (int i = 1; i <= 5; i++) {
    if (i % 2 == 0) {
        continue;
    }
    printf("%d\n", i);
}`, output: '1\n3\n5\n',
    why: '`i % 2` is the remainder after dividing by 2, and it is 0 for even numbers. For those, Continue jumps over Printf straight to `i++`. Break would have ended the whole loop instead.',
    tip: 'In a While loop, change the counter before Continue. Otherwise the change is skipped too, and the loop never ends.' },
  { id: 'node-printf', category: 'node', difficulty: 'beginner', teaches: ['printf'], title: 'Printf node: show text and values',
    asks: ['How do I use the Printf node?', 'Which node prints text on the screen?', 'How do I print a variable?', 'What do Format String and Arguments mean?', 'What does %d mean in printf?'],
    goal: 'The Printf node writes to the terminal. It can show plain text and the values of variables.',
    code: r`int age = 20;
printf("I am %d years old\n", age);`, output: 'I am 20 years old\n',
    why: 'The Format String is the text to print, in double quotes. `%d` is a placeholder for a whole number, and the value comes from the Arguments box. `\\n` ends the line, so the next output starts on a new one.',
    tip: 'Use one argument for each placeholder, in the same order: `%d` whole number, `%f` decimal, `%c` one character, `%s` text. Wrong pairs print strange numbers.' },
  { id: 'node-scanf', category: 'node', difficulty: 'beginner', teaches: ['scanf'], title: 'Scanf node: read what the user types',
    asks: ['How do I use the Scanf node?', 'Which node reads a number from the user?', 'How do I take input?', 'Why do I need & in scanf?'],
    goal: 'The Scanf node waits for the user to type a value and stores it in a variable.',
    code: r`int age;
printf("Your age: ");
scanf("%d", &age);
printf("Next year you will be %d\n", age + 1);`, stdin: '20\n', output: 'Your age: Next year you will be 21\n',
    why: '`%d` tells scanf to read a whole number. `&age` means "the address of age", which is where scanf must put the value. After you press Enter, age holds what you typed and the program goes on.',
    tip: 'Forgetting `&` is the most common mistake, and it usually crashes the program. The only common exception is reading a word into a char array with `%s`.' },
  { id: 'node-function-def', category: 'node', difficulty: 'intermediate', teaches: ['function-def', 'return'], title: 'Define Func node: write your own function',
    asks: ['How do I use the Define Func node?', 'How do I create my own function?', 'How do I write a function that returns a value?', 'What are Parameters and Return Type?'],
    goal: 'The Define Func node creates a reusable block of code with a name. This function adds two numbers and gives back the result.',
    code: r`#include <stdio.h>
int add(int a, int b) {
    return a + b;
}
int main() {
    int sum = add(3, 4);
    printf("%d\n", sum);
    return 0;
}`, output: '7\n',
    why: 'Parameters (`int a, int b`) receive the values sent by the caller. The Return node hands the answer back, so `add(3, 4)` becomes 7 and is stored in sum. Return Type `int` says what kind of value comes back.',
    tip: 'Defining a function does not run it. Something must call it. Define Func has no Prev handle: it stands on its own, and its Body handle starts the function’s own chain.' },
  { id: 'node-function-call', category: 'node', difficulty: 'beginner', teaches: ['function-call'], title: 'Call Func node: run a function',
    asks: ['How do I use the Call Func node?', 'How do I run a function I wrote?', 'How do I call a function from main?', 'How do I pass arguments to a function?'],
    goal: 'The Call Func node runs a function by name and can send values to it.',
    code: r`#include <stdio.h>
void greet(int times) {
    for (int i = 0; i < times; i++) {
        printf("Hello!\n");
    }
}
int main() {
    greet(2);
    return 0;
}`, output: 'Hello!\nHello!\n',
    why: 'When C reaches `greet(2);` it jumps into greet with `times` set to 2, runs its Body, then returns to main and continues. The Name in Call Func must match the Name in Define Func exactly.',
    tip: 'If the function gives back a value you want to keep, call it in the Value box of a Variable or Assign node instead, such as `add(3, 4)`. Call Func ignores the returned value.' },
  { id: 'node-return', category: 'node', difficulty: 'beginner', teaches: ['return'], title: 'Return node: finish a function and give back a value',
    asks: ['How do I use the Return node?', 'What does return 0 mean?', 'How do I send a value back from a function?', 'Does code after return run?'],
    goal: 'The Return node ends the function it is in and hands a value back to whoever called it.',
    code: r`#include <stdio.h>
int larger(int a, int b) {
    if (a > b) {
        return a;
    }
    return b;
}
int main() {
    printf("%d\n", larger(3, 7));
    return 0;
}`, output: '7\n',
    why: 'For 3 and 7 the condition is false, so the first Return is skipped and `return b` gives 7 back to Printf. In main, `return 0` tells the computer that all went well.',
    tip: 'Nothing after a Return runs in that function. If some nodes never run, check whether a Return comes before them.' },
  { id: 'node-variable', category: 'node', difficulty: 'beginner', teaches: ['variable'], title: 'Variable node: store a value',
    asks: ['How do I use the Variable node?', 'How do I create a variable?', 'How do I store a number?', 'What types can a variable have in SeeC?'],
    goal: 'The Variable node creates a named place in memory that holds one value. Here one holds a whole number and one a price.',
    code: r`int count = 3;
double price = 9.5;
printf("%d items, %.2f each\n", count, price);`, output: '3 items, 9.50 each\n',
    why: 'The Type tells C how much memory to reserve and how to read it. `int` is for whole numbers and `double` for decimals. The Name is how you refer to it later, and the Value is what it starts with.',
    tip: 'The Type dropdown offers int, float, char, double, void and long. Create each variable once; to change it later use an Assign or Math node. A variable with an empty Value holds garbage until you set it.' },
  { id: 'node-array', category: 'node', difficulty: 'beginner', teaches: ['array'], title: 'Array node: store many values under one name',
    asks: ['How do I use the Array node?', 'How do I create an array?', 'How do I store a list of numbers?', 'At what index does an array start?'],
    goal: 'The Array node creates a row of values of the same type. This program stores three marks and prints them all.',
    code: r`int marks[3] = {70, 85, 90};
for (int i = 0; i < 3; i++) {
    printf("Mark %d: %d\n", i + 1, marks[i]);
}`, output: 'Mark 1: 70\nMark 2: 85\nMark 3: 90\n',
    why: 'The three values sit side by side in memory. The index in square brackets picks one, and indexes start at 0, so the elements are `marks[0]`, `marks[1]` and `marks[2]`. The For loop visits each index in turn.',
    tip: 'Type Initial Values without braces: `70, 85, 90`. SeeC adds them. `marks[3]` does not exist in an array of 3; C will not warn you, it just reads the wrong memory.' },
  { id: 'node-array-access', category: 'node', difficulty: 'beginner', teaches: ['array-access'], title: 'Array Access node: read or change one element',
    asks: ['How do I use the Array Access node?', 'How do I change one element of an array?', 'How do I set the second element of an array?', 'How do I read a value from an array?', 'How do I use array indexing?'],
    goal: 'The Array Access node works on one element of an array. Its Action box chooses between changing the element and copying it into a variable.',
    code: r`int scores[3] = {10, 20, 30};
int first;
scores[1] = 99;
first = scores[0];
printf("%d %d\n", first, scores[1]);`, output: '10 99\n',
    why: 'Action `arr[i] = value` writes: the second element (index 1) becomes 99. Action `value = arr[i]` reads: the first element (index 0) is copied into `first`. The array itself is not changed by reading.',
    tip: 'The second element has index 1, not 2. Keep the index between 0 and size - 1.' },
  { id: 'node-array-2d', category: 'node', difficulty: 'intermediate', teaches: ['array', 'array-access'], title: '2D arrays: rows and columns with the Array node',
    asks: ['How do I make a 2D array in SeeC?', 'How do I use the Columns field of the Array node?', 'How do I store a grid or matrix?', 'How does grid[1][2] work?'],
    goal: 'Filling in the Columns box of an Array node turns it into a table with rows and columns. This program changes one cell and prints the table.',
    code: r`int grid[2][3] = {{1, 2, 3}, {4, 5, 6}};
grid[1][2] = 9;
for (int row = 0; row < 2; row++) {
    for (int col = 0; col < 3; col++) {
        printf("%d ", grid[row][col]);
    }
    printf("\n");
}`, output: '1 2 3 \n4 5 9 \n',
    why: 'The first index is the row and the second is the column, both starting at 0. `grid[1][2]` is therefore the last cell of the second row. The outer loop goes through the rows, and for each row the inner loop goes through the columns.',
    tip: 'Size is the number of rows. Leave Columns empty for an ordinary array. Print the new line after the inner loop, in the outer loop’s Body.' },
  { id: 'node-struct', category: 'node', difficulty: 'intermediate', teaches: ['struct', 'struct-var'], title: 'Struct and Struct Var nodes: group related values',
    asks: ['How do I use the Struct node?', 'How do I create a struct?', 'How do I use the Struct Var node?', 'How do I group x and y together?', 'How do I read a struct member?'],
    goal: 'The Struct node describes a new type made of several values. The Struct Var node then creates a variable of that type.',
    code: r`#include <stdio.h>
struct Point {
    int x;
    int y;
};
int main() {
    struct Point p = {3, 4};
    p.x = 10;
    printf("%d, %d\n", p.x, p.y);
    return 0;
}`, output: '10, 4\n',
    why: 'The Struct node is only the plan: its Body handle lists the members as Variable nodes. Struct Var builds a real one called p, and `3, 4` fill the members in order. A dot reaches one member, so `p.x` can be read or changed like any variable.',
    tip: 'Leave the Value box of the member variables empty. The Struct node has no Prev or Next handle; it stands alone on the canvas and SeeC writes it above main.' },
  { id: 'node-assignment', category: 'node', difficulty: 'beginner', teaches: ['assignment'], title: 'Assign node: change a variable',
    asks: ['How do I use the Assign node?', 'How do I change the value of a variable?', 'How do I update a variable?', 'What is the difference between Variable and Assign?'],
    goal: 'The Assign node gives a new value to a variable that already exists.',
    code: r`int x = 5;
x = x * 2 + 1;
printf("%d\n", x);`, output: '11\n',
    why: 'C works out the right side first, using the old value: 5 * 2 + 1 is 11. Then it stores the result in x, and the old value is gone. In C, `=` means "store in", not "is equal to".',
    tip: 'Use the Variable node once to create x, then Assign to change it. A second Variable node with the same name gives a "redefinition" error.' },
  { id: 'node-arithmetic', category: 'node', difficulty: 'beginner', teaches: ['arithmetic'], title: 'Math node: add, subtract, multiply, divide or take the remainder',
    asks: ['How do I use the Math node?', 'How do I add to a variable?', 'How do I calculate in SeeC?', 'What does the Op dropdown do?', 'How do I multiply or divide a variable?'],
    goal: 'The Math node changes a variable with one calculation. The Op dropdown offers +, -, *, / and %.',
    code: r`int total = 10;
total += 5;
total *= 2;
total %= 7;
printf("%d\n", total);`, output: '2\n',
    why: 'Each Math node takes the current value, applies the operator and stores the result back: 10 + 5 is 15, 15 * 2 is 30, and 30 % 7 is 2, the remainder of the division. In C this is written `total += 5;`.',
    tip: 'Dividing two whole numbers drops the decimals: 7 / 2 is 3. Use a double variable when you need 3.5. For a longer formula, use Assign.' },
  { id: 'node-comment', category: 'node', difficulty: 'beginner', teaches: ['comment'], title: 'Comment node: leave a note in the code',
    asks: ['How do I use the Comment node?', 'How do I write a comment?', 'How do I add a note to my program?', 'Does a comment change my program?'],
    goal: 'The Comment node writes a note for people reading the program. The computer ignores it.',
    code: r`// Price in taka
int price = 50;
printf("%d\n", price);`, output: '50\n',
    why: 'SeeC writes your text after `//`. The compiler skips everything from `//` to the end of that line, so the program prints exactly the same with or without it.',
    tip: 'Explain why you do something, not what the node already says. "Price in taka" helps; "make a variable" does not.' },
  { id: 'node-literal', category: 'node', difficulty: 'intermediate', teaches: ['literal'], title: 'Literal node: type a C statement yourself',
    asks: ['How do I use the Literal node?', 'How do I type a C statement myself?', 'What is the Literal node for?', 'How do I write i++ as a node?'],
    goal: 'The Literal node puts any single C statement into the program. It is the way to use C features that have no node of their own.',
    code: r`int n = 4;
n++;
printf("%d\n", n);`, output: '5\n',
    why: 'SeeC copies the text into the C code and adds the semicolon. `n++` adds 1 to n, so 4 becomes 5. The other nodes check their fields for you; this one trusts what you type.',
    tip: 'Do not type the final `;`, because SeeC adds it. If another node can do the job, use that one: it is easier to read and harder to get wrong.' },
  { id: 'node-malloc', category: 'node', difficulty: 'intermediate', teaches: ['malloc', 'free'], title: 'Malloc node: ask for memory while the program runs',
    asks: ['How do I use the Malloc node?', 'How do I allocate memory?', 'How do I make an array whose size is decided at run time?', 'When do I need malloc?'],
    goal: 'The Malloc node reserves memory while the program runs, so the size can come from the user. This program makes room for n numbers.',
    code: r`#include <stdio.h>
#include <stdlib.h>
int main() {
    int n = 3;
    int *items = malloc((n) * sizeof(int));
    for (int i = 0; i < n; i++) {
        items[i] = i * 10;
    }
    printf("%d %d %d\n", items[0], items[1], items[2]);
    free(items);
    return 0;
}`, output: '0 10 20\n',
    why: 'Malloc reserves space for 3 ints and gives back the address of the first one, which is stored in the pointer `items`. From then on you use it like an array. `sizeof(int)` is the size of one element, so SeeC multiplies it by Count.',
    tip: 'Every Malloc needs one Free node when you are done. The new memory holds garbage, so fill it before reading. malloc needs stdlib.h.' },
  { id: 'node-realloc', category: 'node', difficulty: 'intermediate', teaches: ['realloc'], title: 'Realloc node: make allocated memory bigger',
    asks: ['How do I use the Realloc node?', 'How do I resize a dynamic array?', 'How do I make an allocated array bigger?', 'Does realloc keep my old values?'],
    goal: 'The Realloc node changes the size of memory you got from Malloc and keeps the values already in it.',
    code: r`#include <stdio.h>
#include <stdlib.h>
int main() {
    int *items = malloc((2) * sizeof(int));
    items[0] = 5;
    items[1] = 6;
    items = realloc(items, (3) * sizeof(int));
    items[2] = 7;
    printf("%d %d %d\n", items[0], items[1], items[2]);
    free(items);
    return 0;
}`, output: '5 6 7\n',
    why: 'The first two numbers survive and there is now room for a third. Realloc may move the block to a new place, which is why its result is stored back in the same pointer.',
    tip: 'New Count is the new total, not how many to add. Going from 2 to 3 elements means typing 3.' },
  { id: 'node-free', category: 'node', difficulty: 'intermediate', teaches: ['free'], title: 'Free node: give memory back',
    asks: ['How do I use the Free node?', 'How do I release memory?', 'What is a memory leak?', 'What happens if I forget to free memory?'],
    goal: 'The Free node returns memory from Malloc or Realloc to the computer when you no longer need it.',
    code: r`#include <stdio.h>
#include <stdlib.h>
int main() {
    int *box = malloc((1) * sizeof(int));
    box[0] = 42;
    printf("%d\n", box[0]);
    free(box);
    return 0;
}`, output: '42\n',
    why: 'C never gives allocated memory back on its own while the program runs. Memory that is reserved but no longer used is called a memory leak, and a long-running program with leaks slowly eats the computer’s memory.',
    tip: 'Put Free last, after the final use of the pointer, and free each block only once. Do not free ordinary variables or arrays; C handles those.' },

  { id: 'core-pointer', category: 'node', difficulty: 'intermediate', teaches: ['variable'], title: 'Pointers: store the address of a variable',
    asks: ['How do I use a pointer in SeeC?', 'How do I declare a pointer?', 'What do & and * mean?', 'Is there a pointer node?', 'What is a pointer?'],
    goal: 'A pointer is a variable that holds the address of another variable. SeeC has no separate pointer node: a Variable node whose Name starts with `*` makes one.',
    code: r`int x = 5;
int *p = &x;
*p = 20;
printf("%d\n", x);`, output: '20\n',
    why: '`&x` means "the address of x", so p now points at x. `*p` means "the variable p points at", so storing 20 in `*p` changes x itself. That is why printing x shows 20.',
    tip: 'Read `&` as "address of" and `*` as "the thing it points at". Never use `*p` before p points at something; that is a common cause of crashes.' },
  { id: 'core-char', category: 'node', difficulty: 'beginner', teaches: ['variable'], title: 'Characters: store one letter',
    asks: ['How do I store a single letter?', 'How do I use the char type?', 'What is the difference between single and double quotes?', 'How do I print a character?'],
    goal: 'A `char` variable holds one character. This program stores a grade and prints it.',
    code: r`char grade = 'A';
printf("Grade: %c\n", grade);
printf("Code: %d\n", grade);`, output: 'Grade: A\nCode: 65\n',
    why: 'Computers store letters as numbers. `%c` shows the number as a letter and `%d` shows the number itself, which is 65 for A.',
    tip: "Use single quotes for one character, 'A', and double quotes for text, \"A\". Mixing them up gives a warning or strange output." },
  { id: 'core-string', category: 'node', difficulty: 'beginner', teaches: ['array'], title: 'Strings: store a word with the Array node',
    asks: ['How do I store text or a name?', 'How do I make a string in SeeC?', 'How do I read a word from the user?', 'What does %s mean?'],
    goal: 'C stores text in an array of characters. This program asks for a name and greets the user.',
    code: r`char name[20];
printf("Name: ");
scanf("%19s", name);
printf("Hello, %s!\n", name);`, stdin: 'Rima\n', output: 'Name: Hello, Rima!\n',
    why: 'Each letter takes one element, and C adds a hidden end mark `\\0` after the last one so that `%s` knows where to stop. `%19s` reads at most 19 letters, which leaves room for the end mark. An array name is already an address, so scanf needs no `&` here.',
    tip: '`%s` stops at a space, so "Rima Khan" is read as "Rima". For a whole line, use fgets with a Call Func node.' },
  { id: 'core-nested-loop', category: 'node', difficulty: 'intermediate', teaches: ['for'], title: 'Nested loops: a loop inside a loop',
    asks: ['How do I put a loop inside another loop?', 'How do nested for loops work?', 'How do I print a rectangle of stars?', 'How do I repeat a repetition?'],
    goal: 'A For node inside the Body of another For node repeats a whole loop. This one prints a rectangle of stars.',
    code: r`for (int row = 0; row < 2; row++) {
    for (int col = 0; col < 4; col++) {
        printf("*");
    }
    printf("\n");
}`, output: '****\n****\n',
    why: 'For every single round of the outer loop, the inner loop runs from start to finish. The outer loop makes 2 rows and the inner loop prints 4 stars in each, 8 stars in total.',
    tip: 'Give the two loops different counters. Using `i` in both makes the program hard to follow and easy to break.' },
  { id: 'core-logical', category: 'node', difficulty: 'beginner', teaches: ['if'], title: 'Combine conditions with &&, || and !',
    asks: ['How do I check two conditions at once?', 'How do I use and / or in a condition?', 'What do && and || mean?', 'How do I check if a number is between 1 and 10?'],
    goal: 'The operators `&&` (and), `||` (or) and `!` (not) join conditions in one Condition box. This program checks whether a number is between 1 and 10.',
    code: r`int n = 7;
if (n >= 1 && n <= 10) {
    printf("In range\n");
}
if (n == 0 || n == 100) {
    printf("Edge value\n");
}`, output: 'In range\n',
    why: '`&&` needs both sides to be true; 7 is at least 1 and at most 10, so the message is printed. `||` needs only one side to be true, but 7 is neither 0 nor 100, so the second Body is skipped.',
    tip: 'Do not write `1 <= n <= 10`. C accepts it, but it is always true. Write the two comparisons and join them with `&&`.' },
];
