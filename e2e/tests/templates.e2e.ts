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
