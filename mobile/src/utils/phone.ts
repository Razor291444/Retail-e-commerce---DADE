/** « 06 12 34 56 78 » devient « +33612345678 ». Vide si le numéro n'est pas valide. */
export function internationalPhone(text: string): string {
  const digits = text
    .replace(/[\s.()-]/g, "")
    .replace(/^00/, "+")
    .replace(/^0(?=\d{9}$)/, "+33")
    .replace(/^\+330/, "+33");
  return /^\+[1-9]\d{7,14}$/.test(digits) ? digits : "";
}
