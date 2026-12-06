// String.prototype.normalize, comparing a precomposed character with its decomposed form.
console.log('"\u00e9".normalize("NFD") === "e\u0301"', '\u00e9'.normalize('NFD') === 'e\u0301');
