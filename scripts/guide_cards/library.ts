import type { CardSource } from './types';
const r = String.raw;
const main = (headers: string, body: string) =>
  `${headers.split(' ').map(h => `#include <${h}>`).join('\n')}\nint main() {\n${body}\n    return 0;\n}`;

/** The library functions beginners meet. SeeC has no node for most of them: they are typed in a field. */
export const LIBRARY_CARDS: CardSource[] = [
  { id: 'lib-format-specifiers', category: 'library', difficulty: 'beginner', title: 'stdio.h: format specifiers for printf',
    asks: ['Which format specifier do I use for each type?', 'How do I print two decimal places?', 'What is the difference between %d, %f, %c and %s?', 'How do I print a double?'],
    goal: 'Format specifiers tell printf how to show a value. This program prints one of each common kind.',
    code: r`int n = 7;
double pi = 3.14159;
char letter = 'C';
char word[10] = "SeeC";
printf("%d %.2f %c %s\n", n, pi, letter, word);`, output: '7 3.14 C SeeC\n',
    why: '`%d` shows a whole number, `%f` a decimal, `%c` one character and `%s` text. `.2` in `%.2f` keeps two digits after the point. The arguments are matched with the specifiers from left to right.',
    tip: 'printf uses `%f` for double, but scanf needs `%lf` for double and `%f` for float. If a value read by scanf stays 0, check this first.' },
  { id: 'lib-puts', category: 'library', difficulty: 'beginner', title: 'stdio.h: puts prints a line of text',
    asks: ['How do I use puts?', 'What is the difference between puts and printf?', 'Is there a puts node?'],
    goal: '`puts` prints one line of text and moves to the next line by itself. SeeC has no puts node; use Call Func.',
    code: r`puts("Welcome");
puts("to SeeC");`, output: 'Welcome\nto SeeC\n',
    why: 'Call Func with Name `puts` writes `puts("Welcome");`. Unlike printf, puts adds the new line for you, but it cannot fill in values such as `%d`.',
    tip: 'Use Printf when you want to show a variable. Use puts only for fixed text.' },
  { id: 'lib-fgets', category: 'library', difficulty: 'intermediate', title: 'stdio.h: fgets reads a whole line',
    asks: ['How do I read a full line with spaces?', 'How do I use fgets?', 'How do I input a sentence?', 'Why does scanf stop at a space?'],
    goal: '`fgets` reads a whole line, spaces included, which `scanf("%s")` cannot do. SeeC has no fgets node; use Call Func.',
    code: main('stdio.h string.h', r`    char line[50];
    fgets(line, 50, stdin);
    line[strcspn(line, "\n")] = 0;
    printf("You wrote: %s!\n", line);`), stdin: 'I like C\n', output: 'You wrote: I like C!\n',
    why: 'The arguments are where to store the text, how much room there is, and where to read from (`stdin` is the keyboard). fgets also stores the Enter key. `strcspn` finds its position and the Array Access node replaces it with 0, the end of the text.',
    tip: 'If fgets seems to be skipped after a scanf, the Enter key from scanf is still waiting. Put a space before the format, `scanf(" %c", ...)`, or read everything with fgets.' },
  { id: 'lib-calloc', category: 'library', difficulty: 'intermediate', title: 'stdlib.h: calloc reserves memory filled with zeros',
    asks: ['How do I use calloc?', 'What is the difference between malloc and calloc?', 'Is there a calloc node?', 'How do I allocate memory set to zero?'],
    goal: '`calloc` reserves memory like malloc, and also sets every element to 0. SeeC has no calloc node: call it in the Value box of a Variable node.',
    code: main('stdio.h stdlib.h', r`    int *counts = calloc(3, sizeof(int));
    counts[1] = 5;
    printf("%d %d %d\n", counts[0], counts[1], counts[2]);
    free(counts);`), output: '0 5 0\n',
    why: 'calloc takes two arguments, how many elements and the size of one. The Name `*counts` makes a pointer that holds the address of the block. The elements you did not set print as 0; with malloc they could be anything.',
    tip: 'Release it with a Free node, exactly like malloc. Choose calloc for counters and totals that must start at 0.' },
  { id: 'lib-rand', category: 'library', difficulty: 'intermediate', title: 'stdlib.h: rand and srand make random numbers',
    asks: ['How do I make a random number?', 'How do I roll a dice?', 'Why does rand give the same numbers every time?', 'How do I use srand?', 'Is there a random node?'],
    goal: '`rand` gives a random whole number. This program rolls a dice from 1 to 6. SeeC has no random node, so the call goes in a Value box.',
    code: main('stdio.h stdlib.h time.h', r`    srand(time(NULL));
    int dice = rand() % 6 + 1;
    printf("You rolled %d\n", dice);`), output: /^You rolled [1-6]\r?\n$/,
    why: '`rand() % 6` is a remainder from 0 to 5, and adding 1 makes it 1 to 6. `srand(time(NULL))` starts the generator from the current time, so each run gives a different result.',
    tip: 'Call srand once, at the start of main. Without it you get the same "random" numbers on every run; inside a loop it gives the same number again and again.' },
  { id: 'lib-exit', category: 'library', difficulty: 'intermediate', title: 'stdlib.h: exit ends the whole program',
    asks: ['How do I end the whole program from a function?', 'How do I use exit?', 'What is the difference between return and exit?'],
    goal: '`exit` ends the program at once, from any function. SeeC has no exit node; use Call Func.',
    code: `#include <stdio.h>\n#include <stdlib.h>\nvoid check(int age) {\n    if (age < 0) {\n        printf("Bad age\\n");\n        exit(0);\n    }\n    printf("Age is fine\\n");\n}\nint main() {\n    check(5);\n    check(-1);\n    printf("Never printed\\n");\n    return 0;\n}`, output: 'Age is fine\nBad age\n',
    why: 'The first call is fine, so check returns to main. The second call reaches `exit(0)`, which ends everything, so the last Printf never runs. Return would have ended only the check function.',
    tip: 'By convention 0 means "finished normally" and any other number means "something went wrong".' },
  { id: 'lib-abs', category: 'library', difficulty: 'beginner', title: 'abs and fabs: remove the minus sign',
    asks: ['How do I get the absolute value?', 'How do I use abs?', 'How do I find the difference between two numbers?', 'When do I use fabs?'],
    goal: '`abs` turns a negative whole number into a positive one. Here it gives the distance between two numbers, whichever is larger.',
    code: main('stdio.h stdlib.h math.h', r`    int distance = abs(3 - 10);
    double gap = fabs(2.5 - 4.0);
    printf("%d %.1f\n", distance, gap);`), output: '7 1.5\n',
    why: '3 - 10 is -7, and abs makes it 7. abs is for whole numbers and lives in stdlib.h; fabs is for decimals and lives in math.h.',
    tip: 'Using abs on a decimal drops the fraction: `abs(-1.5)` gives 1. Use fabs for double and float.' },
  { id: 'lib-atoi', category: 'library', difficulty: 'intermediate', title: 'stdlib.h: atoi turns text into a number',
    asks: ['How do I convert a string to an int?', 'How do I use atoi?', 'How do I turn text into a number?'],
    goal: '`atoi` reads the digits in a piece of text and gives you the whole number, so you can calculate with it.',
    code: main('stdio.h stdlib.h', r`    char text[10] = "42";
    int n = atoi(text);
    printf("%d\n", n + 1);`), output: '43\n',
    why: 'The text "42" is two characters, not a number, so you cannot add 1 to it. atoi works out the value 42, and then `n + 1` is 43.',
    tip: 'atoi gives 0 for text that is not a number, such as "abc". You cannot tell that apart from a real "0".' },
  { id: 'lib-strlen', category: 'library', difficulty: 'beginner', title: 'string.h: strlen counts the characters',
    asks: ['How do I find the length of a string?', 'How do I use strlen?', 'How do I count the letters in a word?', 'Is there a string length node?'],
    goal: '`strlen` tells you how many characters a text has. SeeC has no strlen node: call it in the Value box of a Variable node.',
    code: main('stdio.h string.h', r`    char word[20] = "Dhaka";
    int length = strlen(word);
    printf("%d\n", length);`), output: '5\n',
    why: 'strlen walks along the array until it meets the hidden end mark and returns how many characters came before it. The array has room for 20, but only 5 are used.',
    tip: 'The last letter is at index `length - 1`, because indexes start at 0.' },
  { id: 'lib-strcpy', category: 'library', difficulty: 'intermediate', title: 'string.h: strcpy copies text',
    asks: ['How do I copy a string?', 'How do I use strcpy?', 'Why can I not assign a string with =?', 'How do I change the text in a char array?'],
    goal: '`strcpy` copies text into a char array. SeeC has no strcpy node; use Call Func.',
    code: main('stdio.h string.h', r`    char city[20] = "Dhaka";
    strcpy(city, "Sylhet");
    printf("%s\n", city);`), output: 'Sylhet\n',
    why: 'An array cannot be given a new value with `=` after it is created. strcpy copies the letters one by one, end mark included. The first argument is where the text goes, the second is where it comes from.',
    tip: 'The target must have room for the text plus 1 for the end mark. strcpy does not check, and writing too far corrupts other variables.' },
  { id: 'lib-strcat', category: 'library', difficulty: 'intermediate', title: 'string.h: strcat joins two texts',
    asks: ['How do I join two strings?', 'How do I use strcat?', 'How do I concatenate text?', 'How do I add a word to the end of a string?'],
    goal: '`strcat` adds one text to the end of another. SeeC has no strcat node; use Call Func.',
    code: main('stdio.h string.h', r`    char full[30] = "Hello, ";
    strcat(full, "world");
    printf("%s\n", full);`), output: 'Hello, world\n',
    why: 'strcat finds the end of the first text and copies the second one there. The first array changes; the second text stays as it was. You cannot join text in C with `+`.',
    tip: 'Make the first array big enough for both texts plus the end mark. Here 7 + 5 + 1 is 13, so 30 is plenty.' },
  { id: 'lib-strcmp', category: 'library', difficulty: 'intermediate', title: 'string.h: strcmp compares two texts',
    asks: ['How do I compare two strings?', 'How do I use strcmp?', 'Why does == not work for strings?', 'How do I check a password?'],
    goal: '`strcmp` tells you whether two texts are the same. This program checks a password. The call goes in the Condition box of an If node.',
    code: main('stdio.h string.h', r`    char password[20] = "seec123";
    if (strcmp(password, "seec123") == 0) {
        printf("Welcome\n");
    } else {
        printf("Wrong password\n");
    }`), output: 'Welcome\n',
    why: 'strcmp compares letter by letter and gives 0 when there is no difference. `==` on two arrays compares their addresses, not their letters, so it is false even for equal texts.',
    tip: 'Remember that 0 means equal. `if (strcmp(a, b))` without `== 0` does the opposite of what most people expect.' },
  { id: 'lib-sqrt', category: 'library', difficulty: 'beginner', title: 'math.h: sqrt gives the square root',
    asks: ['How do I calculate a square root?', 'How do I use sqrt?', 'Is there a square root node?'],
    goal: '`sqrt` gives the square root of a number. SeeC has no sqrt node: call it in a Value box.',
    code: main('stdio.h math.h', r`    double root = sqrt(2);
    printf("%.3f\n", root);`), output: '1.414\n',
    why: 'sqrt always gives a double, because most roots are not whole numbers. `%.3f` shows three digits after the point.',
    tip: 'Store the result in a double, not an int, or the decimals are lost. The square root of a negative number is not a real number, so check for that first.' },
  { id: 'lib-pow', category: 'library', difficulty: 'beginner', title: 'math.h: pow raises a number to a power',
    asks: ['How do I calculate a power?', 'How do I use pow?', 'How do I square a number?', 'Why does ^ not work for powers?'],
    goal: '`pow(a, b)` multiplies a by itself b times. SeeC has no power node: call it in a Value box.',
    code: main('stdio.h math.h', r`    double result = pow(2, 10);
    printf("%.0f\n", result);`), output: '1024\n',
    why: 'pow(2, 10) is 2 * 2 * ... ten times, which is 1024. It gives a double, so print it with `%f`; `%.0f` hides the decimals.',
    tip: 'In C, `^` is not "to the power of"; it works on bits and gives a wrong answer without warning. For a simple square, `x * x` is easiest.' },
  { id: 'lib-round', category: 'library', difficulty: 'beginner', title: 'math.h: round, floor and ceil',
    asks: ['How do I round a number?', 'How do I round up or down?', 'What is the difference between floor and ceil?', 'How do I remove decimals?'],
    goal: '`floor` rounds down, `ceil` rounds up and `round` goes to the nearest whole number. Call them in a Value or Arguments box.',
    code: main('stdio.h math.h', r`    double x = 3.6;
    printf("%.0f %.0f %.0f\n", floor(x), ceil(x), round(x));`), output: '3 4 4\n',
    why: 'All three take a decimal and give back a double with nothing after the point, which is why they are printed with `%.0f` and not `%d`.',
    tip: 'Storing a decimal in an int just cuts the fraction off: 3.9 becomes 3. Use round when you want the nearest number.' },
  { id: 'lib-ctype', category: 'library', difficulty: 'intermediate', title: 'ctype.h: check and change characters',
    asks: ['How do I convert a letter to uppercase?', 'How do I use toupper or tolower?', 'How do I check if a character is a digit?', 'How do I check if a character is a letter?'],
    goal: 'ctype.h has small functions for single characters, such as `toupper` to change a letter and `isdigit` to test one.',
    code: main('stdio.h ctype.h', r`    char c = 'b';
    c = toupper(c);
    printf("%c\n", c);
    if (isdigit('7')) {
        printf("7 is a digit\n");
    }`), output: 'B\n7 is a digit\n',
    why: 'toupper gives back the capital letter, which Assign stores in c. isdigit gives a non-zero number for a digit, and an If node treats any non-zero value as true.',
    tip: 'These work on one character at a time. To change a whole word, call them for each element in a For loop.' },
  { id: 'lib-stdbool', category: 'library', difficulty: 'beginner', title: 'stdbool.h: true and false',
    asks: ['How do I use true and false?', 'Does C have a boolean type?', 'How do I use stdbool.h?', 'How do I make a flag variable?'],
    goal: 'stdbool.h lets you write `true` and `false` instead of 1 and 0, which makes a yes/no variable, called a flag, easier to read.',
    code: main('stdio.h stdbool.h', r`    int found = false;
    found = true;
    if (found) {
        printf("Found it\n");
    }`), output: 'Found it\n',
    why: 'In C, 0 means false and anything else means true. stdbool.h gives those numbers names, so an int can hold them. The If node runs its Body because `found` is not 0.',
    tip: 'The Type dropdown has no bool, so use int. Write `if (found)`, not `if (found = true)`, which stores a value instead of comparing.' },
  { id: 'lib-limits', category: 'library', difficulty: 'intermediate', title: 'limits.h: the largest and smallest int',
    asks: ['What is the largest int in C?', 'How do I use INT_MAX?', 'What is integer overflow?', 'What is limits.h for?'],
    goal: 'limits.h names the limits of each type. `INT_MAX` is the largest value an int can hold.',
    code: main('stdio.h limits.h', r`    printf("%d\n", INT_MAX);
    printf("%d\n", INT_MIN);`), output: '2147483647\n-2147483648\n',
    why: 'An int has a fixed size in memory, so it can only count so far. Going past the limit is called overflow, and the result is no longer reliable.',
    tip: 'If a sum or factorial suddenly turns negative, it has overflowed. Use the long type for bigger values, or double for very large ones.' },
  { id: 'lib-sizeof', category: 'library', difficulty: 'intermediate', title: 'sizeof: how many elements an array has',
    asks: ['How do I get the length of an array?', 'How do I use sizeof?', 'How do I count the elements of an array?'],
    goal: '`sizeof` gives a size in bytes. Dividing the size of an array by the size of one element gives the number of elements.',
    code: r`int nums[4] = {2, 4, 6, 8};
int count = sizeof(nums) / sizeof(nums[0]);
printf("%d\n", count);`, output: '4\n',
    why: 'The whole array takes 16 bytes and one int takes 4, so 16 / 4 is 4. If you change the Size of the array, count follows by itself.',
    tip: 'This works only where the array was created. Inside a function that receives the array, sizeof measures a pointer instead, so pass the length as a second parameter.' },
];
