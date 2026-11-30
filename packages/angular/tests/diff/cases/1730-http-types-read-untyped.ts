// Angular's HTTP value types (HttpResponse, HttpRequest, HttpHeaders, HttpParams, HttpErrorResponse) held untyped, as
// an interceptor's `event: any` or a `catchError((err: any) => …)` holds them: their fields read and methods called by name.
import '@angular/compiler';
import { HttpErrorResponse, HttpHeaders, HttpParams, HttpRequest, HttpResponse } from '@angular/common/http';

const headers = new HttpHeaders({ 'Content-Type': 'application/json', 'X-Trace': 'abc' });
const params = new HttpParams({ fromObject: { q: 'term', page: 2 } });

function describeResponse(res: any): void {
  console.log('response', res.status, res.statusText, res.ok, res.url, res.type);
  console.log('response body', res.body.id, res.body.name);
  console.log('response headers', res.headers.get('x-trace'), res.headers.has('content-type'));
  console.log('response clone', typeof res.clone, 'clone' in res, 'body' in res);
  const cloned: any = res.clone({ body: 'replaced' });
  console.log('response cloned', cloned.body, cloned.status, cloned.url);
}
describeResponse(new HttpResponse({ status: 201, statusText: 'Created', body: { id: 7, name: 'n' }, headers, url: 'https://example.test/items' }));

const defaults: any = new HttpResponse({ body: 'plain' });
console.log('response defaults', defaults.body, defaults.status, defaults.statusText, defaults.ok, defaults.url);

function describeRequest(req: any): void {
  console.log('request', req.method, req.url, req.body.a, req.responseType, req.withCredentials, req.reportProgress);
  console.log('request urlWithParams', req.urlWithParams);
  console.log('request params', req.params.get('q'), req.params.toString());
  console.log('request headers', req.headers.get('Content-Type'), req.headers.keys().join(','));
  const next: any = req.clone({ url: '/other', setHeaders: { Authorization: 'Bearer t' } });
  console.log('request cloned', next.url, next.method, next.body.a, next.headers.get('Authorization'));
}
describeRequest(new HttpRequest('POST', '/items', { a: 1 }, { headers, params, responseType: 'json' }));

const get: any = new HttpRequest('GET', '/plain');
console.log('request get', get.method, get.url, get.body, get.urlWithParams, get.params.keys().length);

function describeError(err: any): void {
  console.log('error', err.status, err.statusText, err.url, err.ok, err.error.reason, err.name);
  console.log('error message', err.message);
  console.log('error headers', err.headers.keys().length, 'status' in err);
}
describeError(new HttpErrorResponse({ status: 404, statusText: 'Not Found', url: '/missing', error: { reason: 'gone' } }));

const anyHeaders: any = headers.set('X-Extra', ['1', '2']);
console.log('headers', anyHeaders.get('X-Trace'), anyHeaders.getAll('x-extra').join('+'), anyHeaders.has('nope'));
const anyParams: any = params.append('page', 3);
console.log('params', anyParams.get('page'), anyParams.getAll('page').join('+'), anyParams.has('q'), anyParams.keys().join(','));
console.log('params string', anyParams.toString(), String(anyParams), `${anyParams}`);
