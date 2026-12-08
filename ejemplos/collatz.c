#include <stdio.h>

int main() {
    int n = 6;
    int pasos = 0;

    printf("Secuencia de Collatz:\n");
    printf("%d ", n);

    while (n != 1) {

        if (n % 2 == 0) {
            n = n / 2;
        } else {
            n = 3 * n + 1;
        }

        printf("%d ", n);

        pasos = pasos + 1;
    }

    printf("\nTotal de pasos: %d\n", pasos);

    return 0;
}