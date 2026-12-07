#include <stdio.h>
int main() {
    int n = 10;
    int a = 0;
    int b = 1;
    int temp;
    int i = 0;

    printf("Serie de Fibonacci:\n");

    while (i < n) {
        printf("%d ", a);

        temp = a + b;
        a = b;
        b = temp;

        i = i + 1;
    }

    printf("\n");

    return 0;
}
