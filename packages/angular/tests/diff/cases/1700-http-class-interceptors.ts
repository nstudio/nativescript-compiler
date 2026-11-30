// Class interceptors provided under HTTP_INTERCEPTORS (a plain service and one extending a class), read as HttpClient's
// chain reads them: each is an object with an `intercept` method, run in the order provided, each seeing the request the
// one before it passed on.
import '@angular/compiler';
import { Injectable, Injector, inject, runInInjectionContext } from '@angular/core';
import { HTTP_INTERCEPTORS, HttpHandler, HttpInterceptor, HttpRequest, HttpResponse } from '@angular/common/http';
import { Observable, of } from 'rxjs';

@Injectable()
class OriginInterceptor implements HttpInterceptor {
  intercept(req: HttpRequest<any>, next: HttpHandler): Observable<any> {
    console.log('origin ran for', req.url);
    return next.handle(req.clone({ url: 'https://example.test' + req.url }));
  }
}

class TokenSource {
  token(): string {
    return 'Bearer token';
  }
}

@Injectable()
class AuthInterceptor extends TokenSource implements HttpInterceptor {
  intercept(req: HttpRequest<any>, next: HttpHandler): Observable<any> {
    console.log('auth ran for', req.url);
    return next.handle(req.clone({ setHeaders: { Authorization: this.token() } }));
  }
}

const injector = Injector.create({
  providers: [
    { provide: HTTP_INTERCEPTORS, useClass: OriginInterceptor, multi: true },
    { provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true },
  ],
});
runInInjectionContext(injector, () => {
  const interceptors = inject<HttpInterceptor[]>(HTTP_INTERCEPTORS as any);
  console.log('interceptors', interceptors.length, interceptors.map((i) => typeof i.intercept).join(','));
  let handler: HttpHandler = {
    handle: (r: HttpRequest<any>) => of(new HttpResponse({ status: 200, body: r.method + ' ' + r.url + ' ' + r.headers.get('Authorization') })),
  };
  for (let i = interceptors.length - 1; i >= 0; i--) {
    const interceptor = interceptors[i];
    const next = handler;
    handler = { handle: (r: HttpRequest<any>) => interceptor.intercept(r, next) };
  }
  handler.handle(new HttpRequest('GET', '/get')).subscribe((event: HttpResponse<string>) => console.log('response', event.body));
});
