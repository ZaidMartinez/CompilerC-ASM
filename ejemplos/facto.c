#include <stdio.h>

int main() {
    int n = 5;
    int factorial = 1;
    int i = 1;

    printf("Calculo de factorial:\n");

    while (i <= n) {
        factorial = factorial * i;
        i = i + 1;
    }

    printf("El factorial de %d es: %d\n", n, factorial);

    return 0;
}