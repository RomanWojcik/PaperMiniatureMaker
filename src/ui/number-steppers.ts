
export function initializeNumberSteppers(): void {
    const inputs = document.querySelectorAll<HTMLInputElement>(
        'input[type="number"]'
    );

    inputs.forEach(input => {
        if (input.parentElement?.classList.contains('number-input'))
            return;

        const wrapper = document.createElement('div');
        wrapper.className = 'number-input';

        input.parentElement?.insertBefore(wrapper, input);
        wrapper.appendChild(input);

        const controls = document.createElement('div');
        controls.className = 'number-steppers';

        const increment = document.createElement('button');
        increment.type = 'button';
        increment.className = 'stepper-button increment';
        increment.innerHTML = '&#9652;';
        increment.setAttribute('aria-label', 'Increase value');

        const decrement = document.createElement('button');
        decrement.type = 'button';
        decrement.className = 'stepper-button decrement';
        decrement.innerHTML = '&#9662;';
        decrement.setAttribute('aria-label', 'Decrease value');

        const changeValue = (direction: 1 | -1) => {
            if (input.disabled || input.readOnly)
                return;

            if (direction === 1)
                input.stepUp();
            else
                input.stepDown();

            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
        };

        increment.addEventListener('click', () => changeValue(1));
        decrement.addEventListener('click', () => changeValue(-1));

        controls.append(increment, decrement);
        wrapper.appendChild(controls);
    });
}
