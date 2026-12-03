import { Application, Frame, Page } from '@nativescript/core';
import { renderNativeScriptApp } from '@nativescript-community/octane';
import { Home } from './Home';

Application.run({
  create: () => {
    const frame = new Frame();
    frame.navigate({
      create: () => {
        const page = new Page();
        page.actionBar.title = 'Octane';
        renderNativeScriptApp(page, Home);
        return page;
      },
    });
    return frame;
  },
});
