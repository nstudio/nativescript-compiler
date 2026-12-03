import { expect, test } from 'e2e';

// `ns create --ts`: the hello-world counter. A tap reaching the view model and the binding updating the label.
test('ts template: tapping TAP counts down', { tags: ['ts'] }, async ({ app, device, screen }) => {
	await device.installApp();
	await app.open();
	await expect(screen.getByText('Tap the button')).toBeVisible();
	await expect(screen.getByText('42 taps left')).toBeVisible();
	await screen.getByRole('button', /^TAP$/i).tap();
	await expect(screen.getByText('41 taps left')).toBeVisible();
	await screen.getByRole('button', /^TAP$/i).tap();
	await expect(screen.getByText('40 taps left')).toBeVisible();
});

// `ns create --ng`: a ListView whose row navigates through the Angular router to a details page.
test('ng template: tapping a person opens its details', { tags: ['ng'] }, async ({ app, device, screen }) => {
	await device.installApp();
	await app.open();
	await expect(screen.getByText('Grace Hopper')).toBeVisible();
	await screen.getByText('Alan Turing').tap();
	await expect(screen.getByText('Nationality:')).toBeVisible();
	await expect(screen.getByText('British')).toBeVisible();
});

// Optional on-demand templates below (`--templates vue,svelte,octane,solid,react` or `--templates extra`).

// `ns create --vue`: stock Vue 3 blank template with a computed message.
test('vue template: renders computed home label', { tags: ['vue'] }, async ({ app, device, screen }) => {
	await device.installApp();
	await app.open();
	await expect(screen.getByText('Home')).toBeVisible();
	await expect(screen.getByText('Blank {N}-Vue app')).toBeVisible();
});

// Svelte 5 runes (`$state`) tap counter built on top of `@nativescript/template-blank-svelte`.
test('svelte template: Svelte 5 runes counter increments on tap', { tags: ['svelte'] }, async ({ app, device, screen }) => {
	await device.installApp();
	await app.open();
	await expect(screen.getByText('Svelte 5 Native')).toBeVisible();
	await expect(screen.getByText('0 taps')).toBeVisible();
	await screen.getByRole('button', /^TAP$/i).tap();
	await expect(screen.getByText('1 taps')).toBeVisible();
	await screen.getByRole('button', /^TAP$/i).tap();
	await expect(screen.getByText('2 taps')).toBeVisible();
});

// Octane (`renderNativeScriptApp` + `useState`) tap counter.
test('octane template: useState counter increments on tap', { tags: ['octane'] }, async ({ app, device, screen }) => {
	await device.installApp();
	await app.open();
	await expect(screen.getByText('Octane NativeScript')).toBeVisible();
	await expect(screen.getByText('0 taps')).toBeVisible();
	await screen.getByRole('button', /^TAP$/i).tap();
	await expect(screen.getByText('1 taps')).toBeVisible();
	await screen.getByRole('button', /^TAP$/i).tap();
	await expect(screen.getByText('2 taps')).toBeVisible();
});

// `ns create --template @nativescript/template-blank-solid-ts`: stock SolidJS starter with StackRouter.
test('solid template: renders Home route', { tags: ['solid'] }, async ({ app, device, screen }) => {
	await device.installApp();
	await app.open();
	await expect(screen.getByText('SolidJS App')).toBeVisible();
});

// `ns create --template @nativescript/template-blank-react`: stock React NativeScript stack navigation starter.
test('react template: navigates between ScreenOne and ScreenTwo', { tags: ['react'] }, async ({ app, device, screen }) => {
	await device.installApp();
	await app.open();
	await expect(screen.getByText(/You're viewing screen one!/)).toBeVisible();
	await screen.getByText('Go to next screen').tap();
	await expect(screen.getByText("You're viewing screen two!")).toBeVisible();
	await expect(screen.getByText('Message: Hello, world!')).toBeVisible();
	await screen.getByText('Go back').tap();
	await expect(screen.getByText(/You're viewing screen one!/)).toBeVisible();
});
