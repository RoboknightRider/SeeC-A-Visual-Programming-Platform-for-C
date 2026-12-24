import type { CardSource } from './types';
const r = String.raw;
type Row = [id: string, level: 'b' | 'i', title: string, asks: string[], goal: string, code: string, output: string, why: string, tip: string, stdin?: string];

/** Classic beginner programs that SeeC's levels don't build. */
const ROWS: Row[] = [
  ['array-input', 'b', 'Input an array from the user', ['How do I input an array?', 'How do I read array values from the user?', 'How do I fill an array with scanf?', 'How do I store 5 typed numbers in an array?'],
    'This program reads 3 numbers into an array and prints them back.',
    r`int nums[3];
for (int i = 0; i < 3; i++) {
    scanf("%d", &nums[i]);
}
for (int i = 0; i < 3; i++) {
    printf("%d ", nums[i]);
}`, '4 8 15 ',
    'scanf reads one number at a time, so a loop repeats it once for each element. `&nums[i]` is the address of the element at index i: first nums[0], then nums[1], then nums[2]. The second loop walks through the same indexes to print them.',
    'Use `i < 3`, not `i <= 3`. The extra round would write outside the array. When the program runs, type the numbers separated by spaces or Enter.', '4 8 15\n'],
  ['array-sum-average', 'b', 'Sum and average of an array', ['How do I find the sum of an array?', 'How do I calculate the average of numbers?', 'How do I add all elements of an array?'],
    'This program adds all the values in an array and works out their average.',
    r`int nums[4] = {10, 20, 30, 45};
int sum = 0;
for (int i = 0; i < 4; i++) {
    sum += nums[i];
}
double average = sum / 4.0;
printf("Sum: %d\n", sum);
printf("Average: %.2f\n", average);`, 'Sum: 105\nAverage: 26.25\n',
    'sum starts at 0 and the loop adds one element in each round, so after the last round it holds the total. Dividing by `4.0` instead of `4` makes C keep the decimals.',
    'If the average has lost its decimals, both sides of `/` were whole numbers. If the sum is a strange huge number, you forgot to start it at 0.'],
  ['array-max-min', 'b', 'Largest and smallest value in an array', ['How do I find the maximum in an array?', 'How do I find the largest number in an array?', 'How do I find the minimum in an array?', 'How do I find max and min?'],
    'This program finds the largest and the smallest number in an array.',
    r`int nums[5] = {12, 45, 7, 30, 21};
int max = nums[0];
int min = nums[0];
for (int i = 1; i < 5; i++) {
    if (nums[i] > max) {
        max = nums[i];
    }
    if (nums[i] < min) {
        min = nums[i];
    }
}
printf("Max: %d\n", max);
printf("Min: %d\n", min);`, 'Max: 45\nMin: 7\n',
    'max and min both start as the first element. Each round compares the next element with the best found so far and replaces it if the new one is better. After the loop every element has been compared once.',
    'Start max from `nums[0]`, not from 0. With only negative numbers, 0 would win even though it is not in the array.'],
  ['linear-search', 'b', 'Linear search', ['How do I do a linear search?', 'How do I search for a number in an array?', 'How do I check if a value is in an array?', 'How do I find the position of an element?'],
    'This program looks through an array from start to end and reports where a number is.',
    r`int nums[5] = {8, 3, 9, 5, 2};
int target = 9;
int position = -1;
for (int i = 0; i < 5; i++) {
    if (nums[i] == target) {
        position = i;
        break;
    }
}
if (position == -1) {
    printf("Not found\n");
} else {
    printf("Found at index %d\n", position);
}`, 'Found at index 2\n',
    'position starts at -1, which can never be a real index, so it means "not found yet". The loop compares each element with the target. On a match it saves the index, and Break stops the search because the rest does not matter.',
    'Decide "Not found" after the loop, not inside it. Inside, it would print once for every element that does not match.'],
  ['binary-search', 'i', 'Binary search', ['How do I do a binary search?', 'How do I search a sorted array quickly?', 'How does binary search work?'],
    'This program finds a number in a sorted array by cutting the search area in half each time.',
    r`int nums[7] = {2, 5, 8, 12, 16, 23, 38};
int target = 23;
int low = 0;
int high = 6;
int position = -1;
while (low <= high) {
    int mid = (low + high) / 2;
    if (nums[mid] == target) {
        position = mid;
        break;
    } else if (nums[mid] < target) {
        low = mid + 1;
    } else {
        high = mid - 1;
    }
}
printf("Index: %d\n", position);`, 'Index: 5\n',
    'low and high mark the part still being searched, and mid is its middle. If the middle value is too small, the target can only be to the right, so low moves past mid. If it is too big, high moves before mid. Seven elements need at most three looks.',
    'The array must be sorted first, or the search throws away the wrong half. Use `mid + 1` and `mid - 1`; without them the loop can run forever.'],
  ['bubble-sort', 'i', 'Bubble sort', ['How do I do a bubble sort?', 'How do I sort an array?', 'How do I sort numbers from small to large?', 'How do I arrange numbers in ascending order?'],
    'This program sorts an array from smallest to largest by swapping neighbours that are in the wrong order.',
    r`int nums[5] = {5, 1, 4, 2, 8};
for (int i = 0; i < 4; i++) {
    for (int j = 0; j < 4 - i; j++) {
        if (nums[j] > nums[j + 1]) {
            int temp = nums[j];
            nums[j] = nums[j + 1];
            nums[j + 1] = temp;
        }
    }
}
for (int i = 0; i < 5; i++) {
    printf("%d ", nums[i]);
}`, '1 2 4 5 8 ',
    'The inner loop compares each pair of neighbours and swaps them if the left one is larger. After one pass the largest number has moved to the end, so each new pass can stop one place earlier: that is the `4 - i`. The variable temp keeps one value safe during the swap.',
    'The loops use 4, one less than the size, because `nums[j + 1]` must stay inside the array. To sort from large to small, change `>` to `<`.'],
  ['selection-sort', 'i', 'Selection sort', ['How do I do a selection sort?', 'How does selection sort work?', 'What is another way to sort an array?'],
    'This program sorts an array by finding the smallest remaining number and moving it to the front.',
    r`int nums[5] = {64, 25, 12, 22, 11};
for (int i = 0; i < 4; i++) {
    int smallest = i;
    for (int j = i + 1; j < 5; j++) {
        if (nums[j] < nums[smallest]) {
            smallest = j;
        }
    }
    int temp = nums[i];
    nums[i] = nums[smallest];
    nums[smallest] = temp;
}
for (int i = 0; i < 5; i++) {
    printf("%d ", nums[i]);
}`, '11 12 22 25 64 ',
    'The outer loop picks the place to fill, starting from index 0. The inner loop finds the index of the smallest number from there to the end. The swap then puts that number in its final place, so the front of the array is always sorted.',
    'smallest holds an index, not a value. Compare `nums[j]` with `nums[smallest]`, not with `smallest`.'],
  ['insertion-sort', 'i', 'Insertion sort', ['How do I do an insertion sort?', 'How does insertion sort work?'],
    'This program sorts an array the way people sort playing cards: it takes each number and slides it into place among the ones before it.',
    r`int nums[5] = {9, 5, 1, 4, 3};
for (int i = 1; i < 5; i++) {
    int key = nums[i];
    int j = i - 1;
    while (j >= 0 && nums[j] > key) {
        nums[j + 1] = nums[j];
        j -= 1;
    }
    nums[j + 1] = key;
}
for (int i = 0; i < 5; i++) {
    printf("%d ", nums[i]);
}`, '1 3 4 5 9 ',
    'key is the number being placed. The While loop moves every larger number one step to the right, which opens a gap, and key goes into that gap. Everything to the left of i is always in order.',
    'Keep `j >= 0` first in the condition. C checks it before `nums[j]`, so it never reads index -1.'],
  ['array-reverse', 'b', 'Reverse an array', ['How do I reverse an array?', 'How do I turn an array around?', 'How do I swap the first and last elements?'],
    'This program turns an array around by swapping the first element with the last, the second with the second last, and so on.',
    r`int nums[5] = {1, 2, 3, 4, 5};
for (int i = 0; i < 5 / 2; i++) {
    int temp = nums[i];
    nums[i] = nums[4 - i];
    nums[4 - i] = temp;
}
for (int i = 0; i < 5; i++) {
    printf("%d ", nums[i]);
}`, '5 4 3 2 1 ',
    '`4 - i` is the partner of index i: 0 goes with 4 and 1 goes with 3. The loop runs `5 / 2`, which is 2, times. The middle element is its own partner and stays where it is.',
    'Stop at half the size. If the loop goes all the way, every pair is swapped twice and the array ends up unchanged.'],
  ['array-count', 'b', 'Count matching elements in an array', ['How do I count how many times a number appears?', 'How do I count even numbers in an array?', 'How do I count elements that match?'],
    'This program counts how many numbers in an array are even.',
    r`int nums[6] = {3, 8, 12, 5, 6, 7};
int count = 0;
for (int i = 0; i < 6; i++) {
    if (nums[i] % 2 == 0) {
        count += 1;
    }
}
printf("Even numbers: %d\n", count);`, 'Even numbers: 3\n',
    'count starts at 0. The loop looks at every element, and the Math node adds 1 only when the condition is true, so at the end count is the number of matches: 8, 12 and 6.',
    'Change only the If condition to count something else, for example `nums[i] == 5` to count fives.'],
  ['second-largest', 'i', 'Second largest number in an array', ['How do I find the second largest number?', 'How do I find the runner-up in an array?'],
    'This program finds the largest and the second largest number in one pass through the array.',
    r`int nums[5] = {12, 45, 7, 30, 21};
int first = -1;
int second = -1;
for (int i = 0; i < 5; i++) {
    if (nums[i] > first) {
        second = first;
        first = nums[i];
    } else if (nums[i] > second && nums[i] != first) {
        second = nums[i];
    }
}
printf("Second largest: %d\n", second);`, 'Second largest: 30\n',
    'When a new largest number appears, the old one becomes the second largest, so it is copied to second before first changes. A number that does not beat first can still beat second, which is what Else If checks.',
    'The start value -1 works only when all numbers are 0 or more. The order of the two Assign nodes matters: save first into second before you replace it.'],
  ['remove-duplicates', 'i', 'Print only the unique values of an array', ['How do I remove duplicates from an array?', 'How do I print unique numbers?', 'How do I skip repeated values?'],
    'This program prints every number of an array only once, even if it appears several times.',
    r`int nums[6] = {4, 2, 4, 7, 2, 9};
for (int i = 0; i < 6; i++) {
    int seen = 0;
    for (int j = 0; j < i; j++) {
        if (nums[j] == nums[i]) {
            seen = 1;
        }
    }
    if (seen == 0) {
        printf("%d ", nums[i]);
    }
}`, '4 2 7 9 ',
    'For each number, the inner loop looks only at the ones before it (`j < i`). If the same number was there, seen becomes 1 and nothing is printed. seen is created inside the outer loop, so it starts at 0 again for each number.',
    'If you create seen above the outer loop, it stays 1 after the first duplicate and nothing more is printed.'],
  ['matrix-add', 'i', 'Add two matrices', ['How do I add two matrices?', 'How do I add two 2D arrays?', 'How do I do matrix addition?'],
    'This program adds two tables of numbers, cell by cell, and prints the result.',
    r`int a[2][2] = {{1, 2}, {3, 4}};
int b[2][2] = {{5, 6}, {7, 8}};
int sum[2][2];
for (int i = 0; i < 2; i++) {
    for (int j = 0; j < 2; j++) {
        sum[i][j] = a[i][j] + b[i][j];
        printf("%d ", sum[i][j]);
    }
    printf("\n");
}`, '6 8 \n10 12 \n',
    'The outer loop goes through the rows and the inner loop through the columns, so every cell is visited once. The same position is read from both tables, added, and stored in sum.',
    'Both matrices must have the same number of rows and columns. The Printf with the new line belongs after the inner loop, inside the outer one.'],
  ['matrix-transpose', 'i', 'Transpose a matrix', ['How do I transpose a matrix?', 'How do I swap rows and columns?'],
    'This program turns the rows of a table into columns.',
    r`int m[2][3] = {{1, 2, 3}, {4, 5, 6}};
for (int col = 0; col < 3; col++) {
    for (int row = 0; row < 2; row++) {
        printf("%d ", m[row][col]);
    }
    printf("\n");
}`, '1 4 \n2 5 \n3 6 \n',
    'Normally the outer loop goes through the rows. Here it goes through the columns, so each printed line shows one column of the original table. The array itself is not changed.',
    'The array is still used as `m[row][col]`. Only the order of the loops is swapped.'],
  ['factorial', 'b', 'Factorial with a loop', ['How do I calculate a factorial?', 'How do I find the factorial of a number?', 'How do I multiply all numbers up to n?'],
    'This program calculates 5!, which means 5 * 4 * 3 * 2 * 1.',
    r`int n = 5;
long result = 1;
for (int i = 2; i <= n; i++) {
    result *= i;
}
printf("%d! = %ld\n", n, result);`, '5! = 120\n',
    'result starts at 1 and is multiplied by 2, 3, 4 and 5 in turn. It must start at 1, because anything multiplied by 0 stays 0.',
    'Factorials grow very fast. 13! is already too big for an int, and on Windows for a long as well. Print a long with `%ld`.'],
  ['factorial-recursion', 'i', 'Factorial with recursion', ['How do I write a recursive function?', 'How do I calculate factorial with recursion?', 'What is recursion?', 'Can a function call itself?'],
    'This program calculates a factorial with a function that calls itself. That is called recursion.',
    r`#include <stdio.h>
int factorial(int n) {
    if (n <= 1) {
        return 1;
    }
    return n * factorial(n - 1);
}
int main() {
    printf("%d\n", factorial(5));
    return 0;
}`, '120\n',
    'factorial(5) needs factorial(4), which needs factorial(3), and so on down to factorial(1), which simply returns 1. Then the answers travel back up: 2, 6, 24, 120. The If node is the stopping point, called the base case.',
    'Without the base case the function calls itself until memory runs out and the program crashes. Each call must also move closer to it, here by using `n - 1`.'],
  ['fibonacci', 'b', 'Fibonacci series', ['How do I print the Fibonacci series?', 'How do I make Fibonacci numbers?', 'How do I print the first 7 Fibonacci numbers?'],
    'This program prints the first 7 Fibonacci numbers. Each number is the sum of the two before it.',
    r`int a = 0;
int b = 1;
for (int i = 0; i < 7; i++) {
    printf("%d ", a);
    int next = a + b;
    a = b;
    b = next;
}`, '0 1 1 2 3 5 8 ',
    'a is the number to print and b is the one after it. next holds their sum. Then both move one step forward: a takes the value of b, and b takes the value of next.',
    'The order of the last two nodes matters. If b changes first, a gets the wrong number.'],
  ['prime-check', 'b', 'Check whether a number is prime', ['How do I check if a number is prime?', 'How do I find prime numbers?', 'How do I make a prime number program?'],
    'This program tells you whether a number is prime, which means it can be divided only by 1 and itself.',
    r`int n = 29;
int isPrime = 1;
if (n < 2) {
    isPrime = 0;
}
for (int i = 2; i * i <= n; i++) {
    if (n % i == 0) {
        isPrime = 0;
        break;
    }
}
if (isPrime == 1) {
    printf("%d is prime\n", n);
} else {
    printf("%d is not prime\n", n);
}`, '29 is prime\n',
    'isPrime starts as 1, meaning yes. The loop tries to divide n by 2, 3, 4 and so on. A remainder of 0 means n can be divided, so it is not prime and Break ends the search. Testing up to `i * i <= n` is enough, because a larger divisor always has a smaller partner.',
    '0 and 1 are not prime, which is what the first If node handles. Start the loop at 2, since every number can be divided by 1.'],
  ['even-odd', 'b', 'Check whether a number is even or odd', ['How do I check if a number is even or odd?', 'How do I find even numbers?', 'How do I test if a number can be divided by 2?'],
    'This program asks for a number and says whether it is even or odd.',
    r`int n;
printf("Number: ");
scanf("%d", &n);
if (n % 2 == 0) {
    printf("Even\n");
} else {
    printf("Odd\n");
}`, 'Number: Odd\n',
    '`n % 2` is the remainder after dividing by 2. It is 0 for even numbers and not 0 for odd ones, so one If with an Else covers both cases.',
    'Test `n % 2 == 0` for even rather than `n % 2 == 1` for odd. For negative odd numbers the remainder is -1.', '7\n'],
  ['largest-of-three', 'b', 'Largest of three numbers', ['How do I find the largest of three numbers?', 'How do I compare three numbers?', 'How do I find the biggest number?'],
    'This program finds the largest of three numbers.',
    r`int a = 12;
int b = 25;
int c = 19;
int max = a;
if (b > max) {
    max = b;
}
if (c > max) {
    max = c;
}
printf("Largest: %d\n", max);`, 'Largest: 25\n',
    'max begins as the first number. Each If compares one more number with the best so far. These are two separate If nodes, not an Else If, because both comparisons must always happen.',
    'This pattern grows easily: for a fourth number, add one more If. For many numbers, use an array and a loop.'],
  ['swap-variables', 'b', 'Swap two variables', ['How do I swap two numbers?', 'How do I exchange two variables?', 'Why do I need a temp variable?'],
    'This program exchanges the values of two variables.',
    r`int a = 5;
int b = 9;
int temp = a;
a = b;
b = temp;
printf("a = %d, b = %d\n", a, b);`, 'a = 9, b = 5\n',
    'Writing `a = b` destroys the old value of a. temp saves it first, so it can be given to b afterwards. Think of moving the contents of two glasses: you need a third, empty glass.',
    'Without temp, both variables end up with the same value.'],
  ['swap-pointers', 'i', 'Swap two variables with pointers and a function', ['How do I swap with pointers?', 'How do I write a swap function?', 'How can a function change my variables?', 'How do I pass by reference?'],
    'This program swaps two variables inside a function by giving it their addresses.',
    r`#include <stdio.h>
void swap(int *a, int *b) {
    int temp = *a;
    *a = *b;
    *b = temp;
}
int main() {
    int x = 5;
    int y = 9;
    swap(&x, &y);
    printf("x = %d, y = %d\n", x, y);
    return 0;
}`, 'x = 9, y = 5\n',
    'C gives functions copies of values, so a function with plain int parameters could never change x and y. Here main sends the addresses, `&x` and `&y`. Inside swap, `*a` is x itself, so the changes are still there after the function ends.',
    'Type `*a` in the Variable box of the Assign node. Forgetting the `&` in the call gives a warning about int and int *, and the program may crash.'],
  ['string-reverse', 'i', 'Reverse a string', ['How do I reverse a string?', 'How do I print a word backwards?', 'How do I turn a word around?'],
    'This program turns a word around by swapping its letters from both ends.',
    r`#include <stdio.h>
#include <string.h>
int main() {
    char word[20] = "hello";
    int length = strlen(word);
    for (int i = 0; i < length / 2; i++) {
        char temp = word[i];
        word[i] = word[length - 1 - i];
        word[length - 1 - i] = temp;
    }
    printf("%s\n", word);
    return 0;
}`, 'olleh\n',
    'strlen gives 5, so the letters are at indexes 0 to 4. `length - 1 - i` is the partner of i, counted from the end. Each round swaps one pair and moves inwards, and the loop stops in the middle.',
    'Do not forget the `- 1`. `word[length]` is the hidden end mark, and moving it to the front makes the text look empty.'],
  ['palindrome', 'i', 'Check for a palindrome', ['How do I check if a word is a palindrome?', 'How do I make a palindrome program?', 'How do I check if a word reads the same backwards?'],
    'This program checks whether a word reads the same forwards and backwards.',
    r`#include <stdio.h>
#include <string.h>
int main() {
    char word[20] = "level";
    int length = strlen(word);
    int same = 1;
    for (int i = 0; i < length / 2; i++) {
        if (word[i] != word[length - 1 - i]) {
            same = 0;
            break;
        }
    }
    if (same == 1) {
        printf("Palindrome\n");
    } else {
        printf("Not a palindrome\n");
    }
    return 0;
}`, 'Palindrome\n',
    'same starts at 1, meaning "no difference found". The loop compares the first letter with the last, the second with the second last, and so on. One pair that differs is enough to know the answer, so Break stops there.',
    'Capital and small letters are different characters: "Level" is not a palindrome here. Use tolower from ctype.h if they should count as equal.'],
  ['count-vowels', 'i', 'Count the vowels in a word', ['How do I count vowels in a string?', 'How do I go through each letter of a word?', 'How do I loop over a string?'],
    'This program counts how many vowels a word has by looking at each letter.',
    r`char word[20] = "education";
int count = 0;
for (int i = 0; word[i] != '\0'; i++) {
    if (word[i] == 'a' || word[i] == 'e' || word[i] == 'i' || word[i] == 'o' || word[i] == 'u') {
        count += 1;
    }
}
printf("Vowels: %d\n", count);`, 'Vowels: 5\n',
    'Every string ends with the hidden character `\\0`, so the loop runs until it meets that mark and needs no length. `||` means "or", so the condition is true when the letter is any of the five.',
    'Write the full comparison each time. `word[i] == \'a\' || \'e\'` is always true, because \'e\' on its own is not 0.'],
  ['sum-to-n', 'b', 'Sum of the numbers from 1 to n', ['How do I add the numbers from 1 to 10?', 'How do I sum numbers with a loop?', 'How do I find the sum of n numbers?'],
    'This program adds all the numbers from 1 to 10.',
    r`int n = 10;
int sum = 0;
for (int i = 1; i <= n; i++) {
    sum += i;
}
printf("Sum: %d\n", sum);`, 'Sum: 55\n',
    'sum starts at 0 and grows by i in each round: 1, 3, 6, 10 and so on up to 55. The Printf is on the loop’s Next handle, so it runs once, when the total is complete.',
    'If you see ten lines instead of one, the Printf is inside the Body of the loop.'],
  ['multiplication-table', 'b', 'Multiplication table', ['How do I print a multiplication table?', 'How do I print the table of 7?', 'How do I make a times table?'],
    'This program prints the multiplication table of a number, here up to 5.',
    r`int n = 7;
for (int i = 1; i <= 5; i++) {
    printf("%d x %d = %d\n", n, i, n * i);
}`, '7 x 1 = 7\n7 x 2 = 14\n7 x 3 = 21\n7 x 4 = 28\n7 x 5 = 35\n',
    'n stays the same while i counts up. The three `%d` are filled in order with n, i and n * i. You can write a calculation straight into the Arguments box.',
    'Change `i <= 5` to `i <= 10` for the full table. Count the `%d` and the arguments: there must be three of each.'],
  ['star-triangle', 'b', 'Print a triangle of stars', ['How do I print a star pattern?', 'How do I print a triangle of stars?', 'How do I make a pyramid pattern?'],
    'This program prints a triangle that grows by one star per line.',
    r`for (int row = 1; row <= 4; row++) {
    for (int star = 1; star <= row; star++) {
        printf("*");
    }
    printf("\n");
}`, '*\n**\n***\n****\n',
    'The outer loop makes the lines. The inner loop prints as many stars as the line number, because its condition is `star <= row`. After the inner loop, one Printf ends the line.',
    'If everything appears on one line, the new line is missing or is inside the inner loop’s Body.'],
  ['reverse-number', 'i', 'Reverse the digits of a number', ['How do I reverse a number?', 'How do I get the digits of a number?', 'How do I turn 1234 into 4321?'],
    'This program turns 1234 into 4321 by taking off one digit at a time.',
    r`int n = 1234;
int reversed = 0;
while (n > 0) {
    int digit = n % 10;
    reversed = reversed * 10 + digit;
    n /= 10;
}
printf("%d\n", reversed);`, '4321\n',
    '`n % 10` is the last digit, and `n / 10` removes it, because whole-number division drops the decimals. Multiplying reversed by 10 moves its digits one place to the left, which makes room for the new one.',
    'The loop changes n, so it is 0 at the end. If you still need the original number, copy it to another variable first.'],
  ['sum-of-digits', 'b', 'Sum of the digits of a number', ['How do I add the digits of a number?', 'How do I find the sum of digits?'],
    'This program adds the digits of a number: 4 + 7 + 2 is 13.',
    r`int n = 472;
int sum = 0;
while (n > 0) {
    sum += n % 10;
    n /= 10;
}
printf("%d\n", sum);`, '13\n',
    'Each round adds the last digit, `n % 10`, and then removes it with `n /= 10`. n goes 472, 47, 4, 0, and the loop ends when no digits are left.',
    'Add the digit before you divide. The other way round, the last digit is lost.'],
  ['gcd', 'i', 'Greatest common divisor', ['How do I find the GCD?', 'How do I find the greatest common divisor?', 'How do I find the HCF of two numbers?', 'How does the Euclidean algorithm work?'],
    'This program finds the largest number that divides two numbers, using Euclid’s method.',
    r`int a = 48;
int b = 18;
while (b != 0) {
    int rest = a % b;
    a = b;
    b = rest;
}
printf("GCD: %d\n", a);`, 'GCD: 6\n',
    'Any number that divides a and b also divides the remainder of a / b. So the pair can be replaced by a smaller pair again and again: 48 and 18, then 18 and 12, then 12 and 6, then 6 and 0. When b is 0, a is the answer.',
    'For the least common multiple, keep the original numbers and use `first / gcd * second`.'],
  ['leap-year', 'b', 'Check for a leap year', ['How do I check if a year is a leap year?', 'How do I make a leap year program?'],
    'This program says whether a year has 366 days.',
    r`int year = 2028;
if ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0) {
    printf("Leap year\n");
} else {
    printf("Not a leap year\n");
}`, 'Leap year\n',
    'A year is a leap year if it can be divided by 4 but not by 100, or if it can be divided by 400. `&&` and `||` put both rules in one condition. 2028 can be divided by 4 and not by 100.',
    'Keep the brackets around the `&&` part so the rule is easy to read. Try 1900 (not a leap year) and 2000 (leap year) to test all the parts.'],
  ['calculator', 'b', 'Simple calculator with Switch', ['How do I make a calculator?', 'How do I use switch with + - * /?', 'How do I read an operator from the user?'],
    'This program reads a calculation such as `6 * 7` and prints the answer.',
    r`double a;
double b;
char op;
scanf("%lf %c %lf", &a, &op, &b);
switch (op) {
    case '+':
        printf("%.2f\n", a + b);
        break;
    case '-':
        printf("%.2f\n", a - b);
        break;
    case '*':
        printf("%.2f\n", a * b);
        break;
    case '/':
        if (b == 0) {
            printf("Cannot divide by zero\n");
        } else {
            printf("%.2f\n", a / b);
        }
        break;
    default:
        printf("Unknown operator\n");
}`, '42.00\n',
    'scanf reads a number, one character and another number. Switch jumps to the Case with the same character, and Break stops it from running the next ones. The division case first makes sure that b is not 0.',
    "Case values are characters, so they need single quotes: '+'. The space before `%c` in the format makes scanf skip the space you typed.", '6 * 7\n'],
  ['guessing-game', 'b', 'Number guessing game', ['How do I make a guessing game?', 'How do I keep asking until the answer is right?', 'How do I make a simple game?'],
    'The user keeps guessing a secret number, and the program answers "Too low" or "Too high" until the guess is right.',
    r`int secret = 7;
int guess;
do {
    printf("Guess: ");
    scanf("%d", &guess);
    if (guess < secret) {
        printf("Too low\n");
    } else if (guess > secret) {
        printf("Too high\n");
    } else {
        printf("Correct!\n");
    }
} while (guess != secret);`, 'Guess: Too low\nGuess: Too high\nGuess: Correct!\n',
    'Do-While fits because the user must guess at least once before there is anything to check. The three branches cover every case, and the loop repeats while the guess is wrong.',
    'Create guess before the loop, not in its Body, because the condition after the Body needs it too. For a random secret, use `rand() % 10 + 1`.', '3\n9\n7\n'],
  ['validate-input', 'b', 'Ask again until the input is valid', ['How do I validate user input?', 'How do I ask again if the input is wrong?', 'How do I make sure a number is in range?', 'How do I keep reading until the user types 0?'],
    'This program accepts only a mark from 0 to 100 and asks again for anything else.',
    r`int mark;
printf("Mark (0-100): ");
scanf("%d", &mark);
while (mark < 0 || mark > 100) {
    printf("Try again: ");
    scanf("%d", &mark);
}
printf("Saved %d\n", mark);`, 'Mark (0-100): Try again: Saved 85\n',
    'The condition describes a wrong mark: below 0 or above 100. While that is true the loop asks again. When the mark is fine the loop ends, or never starts at all.',
    'Use `||` here, not `&&`: a number cannot be below 0 and above 100 at once. If someone types letters, scanf reads nothing, and this simple loop does not end.', '150\n85\n'],
  ['student-record', 'i', 'Student record with a struct', ['How do I make a student record?', 'How do I store name, id and marks together?', 'How do I use a struct for a student?', 'How do I keep student information?'],
    'This program keeps a student’s name, ID and marks together in one struct and prints them.',
    r`#include <stdio.h>
struct Student {
    char name[20];
    int id;
    double marks;
};
int main() {
    struct Student s = {"Rima", 101, 88.5};
    s.marks = 91;
    printf("%s (%d): %.1f\n", s.name, s.id, s.marks);
    return 0;
}`, 'Rima (101): 91.0\n',
    'The Struct node lists the members: an Array node for the name and two Variable nodes. Struct Var makes one student and fills the members in the same order. The dot picks a member, so `s.marks` can be changed without touching the rest.',
    'Text inside a struct cannot be changed with `=`. Use `strcpy(s.name, "Karim")` in a Call Func node.'],
  ['struct-function', 'i', 'Pass a struct to a function', ['How do I pass a struct to a function?', 'How do I use a struct as a parameter?'],
    'This program sends a rectangle to a function, which gives back its area.',
    r`#include <stdio.h>
struct Rect {
    int width;
    int height;
};
int area(struct Rect r) {
    return r.width * r.height;
}
int main() {
    struct Rect box = {6, 4};
    printf("Area: %d\n", area(box));
    return 0;
}`, 'Area: 24\n',
    'A struct travels as one value, so the function needs one parameter instead of two. Inside area, r is a copy of box, and its members are read with a dot.',
    'Write `struct Rect r` in the Parameters box, with the word struct. Because r is a copy, changing it does not change box.'],
  ['dynamic-array', 'i', 'Dynamic array with calloc and free', ['How do I make a dynamic array?', 'How do I create an array with a size from the user?', 'How do I use calloc and free together?', 'How do I store an unknown number of values?'],
    'This program asks how many numbers there will be, reserves exactly that much memory, reads them and prints their total.',
    r`#include <stdio.h>
#include <stdlib.h>
int main() {
    int n;
    printf("How many? ");
    scanf("%d", &n);
    int *nums = calloc(n, sizeof(int));
    if (nums == NULL) {
        printf("No memory\n");
        return 1;
    }
    int total = 0;
    for (int i = 0; i < n; i++) {
        scanf("%d", &nums[i]);
        total += nums[i];
    }
    printf("Total: %d\n", total);
    free(nums);
    return 0;
}`, 'How many? Total: 60\n',
    'The size is known only while the program runs, so a normal Array node cannot decide it in advance. calloc reserves n ints set to 0 and gives their address to the pointer nums, which is then used like an array. NULL means there was not enough memory.',
    'SeeC has no calloc node: type the call in the Value box of a Variable node named `*nums`. Finish with a Free node after the last use.', '3\n10 20 30\n'],
  ['array-to-function', 'i', 'Pass an array to a function', ['How do I pass an array to a function?', 'How do I use an array as a parameter?', 'How do I write a function that adds an array?'],
    'This program gives an array and its length to a function that adds the elements.',
    r`#include <stdio.h>
int sumArray(int nums[], int size) {
    int sum = 0;
    for (int i = 0; i < size; i++) {
        sum += nums[i];
    }
    return sum;
}
int main() {
    int marks[4] = {5, 10, 15, 20};
    printf("%d\n", sumArray(marks, 4));
    return 0;
}`, '50\n',
    'An array is passed as the address of its first element, so the function can reach all of it but does not know where it ends. That is why the size is sent as a second parameter.',
    'Write `int nums[]` in Parameters but only `marks` in the call. The function works on the real array, so any change it makes stays.'],
  ['temperature', 'b', 'Convert Celsius to Fahrenheit', ['How do I convert Celsius to Fahrenheit?', 'How do I make a temperature converter?', 'How do I write a formula in SeeC?'],
    'This program reads a temperature in Celsius and shows it in Fahrenheit.',
    r`double c;
printf("Celsius: ");
scanf("%lf", &c);
double f = c * 9 / 5 + 32;
printf("%.1f F\n", f);`, 'Celsius: 98.6 F\n',
    'The formula goes in the Value box of the second Variable node. C calculates it once, with the number you typed, and stores the result in f.',
    'Do not write `9 / 5 * c`. Both 9 and 5 are whole numbers, so 9 / 5 is 1 and the answer is wrong. Starting with c, a double, keeps the decimals.', '37\n'],
  ['power-loop', 'b', 'Power of a number with a loop', ['How do I calculate a power without pow?', 'How do I multiply a number by itself many times?', 'How do I find 2 to the power of 5?'],
    'This program calculates 2 to the power of 5 with repeated multiplication.',
    r`int base = 2;
int exponent = 5;
int result = 1;
for (int i = 0; i < exponent; i++) {
    result *= base;
}
printf("%d\n", result);`, '32\n',
    'result starts at 1 and is multiplied by the base once per round, five times in all: 2, 4, 8, 16, 32. With exponent 0 the loop never runs and the answer is 1, which is correct.',
    'This works for whole exponents from 0 up. For decimals or negative exponents use pow from math.h.'],
  ['decimal-to-binary', 'i', 'Convert a decimal number to binary', ['How do I convert decimal to binary?', 'How do I print a number in binary?'],
    'This program shows a number in binary, using only the digits 0 and 1.',
    r`int n = 13;
int bits[32];
int count = 0;
while (n > 0) {
    bits[count] = n % 2;
    n /= 2;
    count += 1;
}
for (int i = count - 1; i >= 0; i--) {
    printf("%d", bits[i]);
}
printf("\n");`, '1101\n',
    'Dividing by 2 again and again gives the binary digits as remainders: 1, 0, 1, 1. They come out in reverse order, so they are kept in an array and the For loop prints it from the last one back to the first.',
    'For n = 0 the loop never runs and nothing is printed. Add an If node for that case.'],
];

export const RECIPE_CARDS: CardSource[] = ROWS.map(([id, level, title, asks, goal, code, output, why, tip, stdin]) => ({
  id: `recipe-${id}`, category: 'recipe', difficulty: level === 'b' ? 'beginner' : 'intermediate', title, asks, goal, code, output, why, tip, stdin,
}));

/** Things SeeC doesn't do: a kind "no", and the closest thing it does do, as a working program. */
export const BOUNDARY_CARDS: CardSource[] = [
  { id: 'no-python', category: 'boundary', difficulty: 'beginner', title: 'Python (not supported): use C in SeeC',
    asks: ['Can I write Python in SeeC?', 'How do I use Python?', 'Can SeeC make a Python program?', 'How do I write print() like in Python?'],
    goal: 'SeeC builds C programs only, so it cannot run Python. The ideas are the same, though: Python’s `print(total)` is a Printf node in SeeC.',
    code: r`int total = 3 + 4;
printf("%d\n", total);`, output: '7\n',
    why: 'In Python you write `total = 3 + 4` and `print(total)`. In C a variable also needs a type, which is the Type box of the Variable node, and printf needs a placeholder such as `%d` to show a number.',
    tip: 'Loops, conditions and functions work the same way in both languages. What you learn here will help you when you try Python later.' },
  { id: 'no-other-languages', category: 'boundary', difficulty: 'beginner', title: 'Java or JavaScript (not supported): use C functions',
    asks: ['Can I write Java in SeeC?', 'Can I use JavaScript or HTML?', 'Can I make a website with SeeC?', 'Does SeeC support other languages?'],
    goal: 'SeeC makes C programs that run in the terminal, so Java, JavaScript, HTML and websites are not possible. You can practise the same building blocks, such as functions, in C.',
    code: r`#include <stdio.h>
void showTitle() {
    printf("== My Page ==\n");
}
int main() {
    showTitle();
    return 0;
}`, output: '== My Page ==\n',
    why: 'Java and JavaScript took much of their syntax from C: braces, semicolons, if, for and while look almost the same. A Define Func node gives you what those languages call a method or a function.',
    tip: 'To move to another language later, learn C’s ideas first, not only its symbols.' },
  { id: 'no-cpp-classes', category: 'boundary', difficulty: 'intermediate', title: 'C++ classes, cout and cin (not supported): use struct, Printf and Scanf',
    asks: ['How do I use cout and cin?', 'Can I make a class in SeeC?', 'Does SeeC support C++?', 'How do I use objects?'],
    goal: 'SeeC is for C, which has no classes, `cout` or `cin`; those belong to C++. A struct groups data together, a function works on it, and Printf and Scanf replace cout and cin.',
    code: r`#include <stdio.h>
struct Account {
    int balance;
};
int main() {
    struct Account a = {100};
    a.balance += 50;
    printf("%d\n", a.balance);
    return 0;
}`, output: '150\n',
    why: 'A class holds data and functions in one unit. In C you keep them apart: the Struct node describes the data, and separate functions receive the struct as a parameter.',
    tip: 'If you copied code with `#include <iostream>` or `using namespace std;`, it is C++ and will not compile here.' },
  { id: 'no-threads', category: 'boundary', difficulty: 'intermediate', title: 'Multithreading (not supported): do tasks in turn',
    asks: ['How do I use threads?', 'Can I run two things at the same time?', 'Does SeeC support multithreading?', 'How do I use pthread?'],
    goal: 'SeeC has no nodes for threads, and a SeeC program does one thing at a time. For most beginner programs it is enough to switch between tasks in a loop.',
    code: r`for (int step = 1; step <= 2; step++) {
    printf("Task A step %d\n", step);
    printf("Task B step %d\n", step);
}`, output: 'Task A step 1\nTask B step 1\nTask A step 2\nTask B step 2\n',
    why: 'Each round does a small piece of A and then a small piece of B, so both move forward together. Real threads would let the computer run them at once, but then they can disturb each other’s variables, which is hard to debug.',
    tip: 'Get comfortable with functions and pointers first. Threads are easier to understand after that.' },
  { id: 'no-gui', category: 'boundary', difficulty: 'beginner', title: 'Windows, buttons and graphics (not supported): draw with text',
    asks: ['How do I make a window with buttons?', 'Can I draw graphics in SeeC?', 'How do I make a GUI?', 'Can I show a picture?'],
    goal: 'SeeC programs show text in the terminal, so windows, buttons and pictures are not possible. You can still draw with characters. This program draws a box.',
    code: r`printf("+------+\n");
for (int i = 0; i < 2; i++) {
    printf("|      |\n");
}
printf("+------+\n");`, output: '+------+\n|      |\n|      |\n+------+\n',
    why: 'Each Printf writes one line of the picture. The For node repeats the middle line, so changing one number makes the box taller. The same idea is used for text menus and simple board games.',
    tip: 'Use a menu instead of buttons: print numbered choices, read one with Scanf and handle it with Switch and Case.' },
  { id: 'no-network', category: 'boundary', difficulty: 'intermediate', title: 'Internet and networking (not supported): use input from the user',
    asks: ['How do I connect to the internet?', 'Can I download a web page in C?', 'How do I use sockets?', 'Can I call an API?'],
    goal: 'SeeC has no nodes for networking, and a beginner program cannot easily reach the internet in C. The user can type in the data instead, and your program then works with it.',
    code: r`double rate;
printf("Exchange rate: ");
scanf("%lf", &rate);
printf("10 dollars = %.2f taka\n", 10 * rate);`, stdin: '120.5\n', output: 'Exchange rate: 10 dollars = 1205.00 taka\n',
    why: 'The part you want to learn is what to do with the data, and that is the same wherever it comes from. Scanf takes the place of the download.',
    tip: 'Read a double with `%lf`. With `%f` the value is stored wrongly.' },
  { id: 'no-database', category: 'boundary', difficulty: 'intermediate', title: 'Databases (not supported): use arrays that belong together',
    asks: ['How do I use a database?', 'Can I use SQL or MySQL?', 'How do I save many records?', 'How do I store a list of students?'],
    goal: 'SeeC cannot connect to a database. While the program runs, you can keep records in arrays: the same index in each array belongs to the same person.',
    code: r`int ids[3] = {101, 102, 103};
int marks[3] = {80, 65, 92};
int wanted = 102;
for (int i = 0; i < 3; i++) {
    if (ids[i] == wanted) {
        printf("Marks: %d\n", marks[i]);
    }
}`, output: 'Marks: 65\n',
    why: 'Looking for the ID and printing the marks at the same index does what a simple SQL query does: "select the marks where the id is 102".',
    tip: 'The data is gone when the program ends. Keep the arrays the same length, and always change them together.' },
  { id: 'no-ai', category: 'boundary', difficulty: 'intermediate', title: 'Machine learning (not supported): start with rules and averages',
    asks: ['Can I make an AI in SeeC?', 'How do I do machine learning in C?', 'How do I make a chatbot?', 'Can I train a model?'],
    goal: 'SeeC has no machine learning tools. A good first step is a program that decides with a rule. This one predicts the next value as the average of the earlier ones.',
    code: r`int sales[4] = {10, 12, 14, 16};
int sum = 0;
for (int i = 0; i < 4; i++) {
    sum += sales[i];
}
printf("Prediction: %.1f\n", sum / 4.0);`, output: 'Prediction: 13.0\n',
    why: 'Much of machine learning is calculating with large arrays of numbers. Loops, arrays and averages are the base of it, and all of them have nodes in SeeC.',
    tip: 'For a simple chatbot, compare the user’s word with strcmp in an If node and print a fixed answer.' },
  { id: 'no-missing-node', category: 'boundary', difficulty: 'beginner', title: 'No node for it? Use Call Func, a Value box or the Literal node',
    asks: ['What if SeeC has no node for what I need?', 'Why is there no node for this function?', 'How do I use a C function that has no node?', 'Can I add my own node?'],
    goal: 'SeeC has nodes for the most common parts of C, and you cannot add new node types. Other C functions still work when you type them into a field.',
    code: r`#include <stdio.h>
#include <ctype.h>
int main() {
    char big = toupper('s');
    putchar(big);
    putchar('\n');
    return 0;
}`, output: 'S\n',
    why: 'A function that gives back a value goes in the Value box of a Variable or Assign node, like toupper here. A function that only does something goes in a Call Func node, like putchar. Any other single statement can go in a Literal node.',
    tip: 'SeeC adds the header for common library functions by itself. For a less common one, add an Include node.' },
];
