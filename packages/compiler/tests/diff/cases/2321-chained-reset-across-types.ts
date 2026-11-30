// `a = b = value` where `b` is untyped and `a` is typed: each target holds the value.
class Connection {
  constructor(readonly id: number) {}
}
interface Holder<T> {
  value: T;
}
function share<T>(start: T) {
  let connection: Connection | undefined;
  let subject: Holder<T> | Connection | number | undefined;
  const reset = () => {
    connection = subject = undefined;
  };
  return {
    open(id: number) {
      connection = new Connection(id);
      subject = { value: start };
    },
    reset,
    replace(id: number) {
      connection = subject = new Connection(id);
    },
    state: () => `${connection === undefined ? 'none' : connection.id} ${subject === undefined ? 'none' : subject instanceof Connection ? subject.id : typeof subject}`,
  };
}
const s = share('x');
s.open(4);
console.log(s.state());
s.reset();
console.log(s.state());
s.replace(9);
console.log(s.state());
