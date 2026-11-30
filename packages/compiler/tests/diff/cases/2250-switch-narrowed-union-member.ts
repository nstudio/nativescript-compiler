// @app-lenient
// A `switch` on a member of a union parameter narrowed by its discriminant, by `if` and by an outer `switch`.
type Op = '+' | '-' | '*' | '/' | '<' | '>';
type Expr =
  | { kind: 'num'; value: number }
  | { kind: 'neg'; operand: Expr }
  | { kind: 'bin'; op: Op; left: Expr; right: Expr; type: 'number' | 'boolean' }
  | { kind: 'logic'; op: '&&' | '||'; left: Expr; right: Expr; type: 'number' | 'boolean' };

function evaluate(e: Expr): number {
  if (e.kind === 'bin') {
    const l = evaluate(e.left);
    const r = evaluate(e.right);
    switch (e.op) {
      case '+':
        return l + r;
      case '-':
        return l - r;
      case '*':
        return l * r;
      case '/':
        return l / r;
      case '<':
        return l < r ? 1 : 0;
      case '>':
        return l > r ? 1 : 0;
    }
  }
  switch (e.kind) {
    case 'num':
      return e.value;
    case 'neg':
      return -evaluate(e.operand);
    case 'logic':
      switch (e.op) {
        case '&&':
          return evaluate(e.left) && evaluate(e.right);
        case '||':
          return evaluate(e.left) || evaluate(e.right);
      }
  }
  return NaN;
}

const num = (value: number): Expr => ({ kind: 'num', value });
const bin = (op: Op, left: Expr, right: Expr): Expr => ({ kind: 'bin', op, left, right, type: 'number' });
console.log(evaluate(bin('-', bin('*', num(6), num(7)), bin('/', num(9), num(3)))));
console.log(evaluate(bin('<', num(1), num(2))), evaluate(bin('>', num(1), num(2))));
console.log(evaluate({ kind: 'neg', operand: num(5) }));
console.log(evaluate({ kind: 'logic', op: '&&', left: num(0), right: num(4), type: 'number' }));
console.log(evaluate({ kind: 'logic', op: '||', left: num(0), right: num(4), type: 'number' }));
