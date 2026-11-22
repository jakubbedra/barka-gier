import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

const POWROT_KEY = 'barka-gier:powrot';

/** Adres powrotu (np. do Gigatestera) z `?powrot=`; tylko http(s), pamiętany do końca karty. */
function readPowrot(): string | null {
  const fromQuery = new URLSearchParams(window.location.search).get('powrot');
  if (fromQuery) {
    try {
      const url = new URL(fromQuery);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        sessionStorage.setItem(POWROT_KEY, url.toString());
      }
    } catch {
      // niepoprawny adres — ignorujemy
    }
  }
  return sessionStorage.getItem(POWROT_KEY);
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home {
  readonly powrot = readPowrot();
}
