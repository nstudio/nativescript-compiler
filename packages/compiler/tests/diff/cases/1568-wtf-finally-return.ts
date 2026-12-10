// Adapted from wtfjs (github.com/denysdovhan/wtfjs, WTFPL): a return in finally replaces the try block's return.
const finallyWins: any = () => { // wtfjs: Insidious `try..catch`
  try {
    return 2;
  } finally {
    return 3;
  }
};
console.log('try return 2 finally return 3', finallyWins()); // wtfjs: Insidious `try..catch`
