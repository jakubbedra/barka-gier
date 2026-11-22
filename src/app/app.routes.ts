import { Routes } from '@angular/router';
import { Home } from './pages/home/home';
import { PapamobileGame } from './pages/papamobile/papamobile';
import { KotkiGame } from './pages/kotki/kotki';
import { SuperVaticanBros } from './pages/super-vatican-bros/super-vatican-bros';
import { PaprocaGame } from './pages/paproca/paproca';
import { FlappyPapaGame } from './pages/flappy-papa/flappy-papa';
import { Game2137 } from './pages/game-2137/game-2137';
import { CrossyPapaGame } from './pages/crossy-papa/crossy-papa';
import { PopeInvadersGame } from './pages/pope-invaders/pope-invaders';
import { MemoryWadowice } from './pages/memory-wadowice/memory-wadowice';
import { PacPapaGame } from './pages/pac-papa/pac-papa';
import { BazylikaHorrorGame } from './pages/bazylika-horror/bazylika-horror';
import { TnacyKremowkarzGame } from './pages/tnacy-kremowkarz/tnacy-kremowkarz';
import { WazWatykanskiGame } from './pages/waz-watykanski/waz-watykanski';
import { KremowkoidGame } from './pages/kremowkoid/kremowkoid';
import { PielgrzymkaGame } from './pages/pielgrzymka/pielgrzymka';
import { NocWadowiceGame } from './pages/noc-wadowice/noc-wadowice';
import { NocWadowice2Game } from './pages/noc-wadowice-2/noc-wadowice-2';

export const routes: Routes = [
  { path: '', component: Home, title: 'Barka Gier' },
  { path: 'papamobile', component: PapamobileGame, title: 'Papamobile' },
  { path: 'kotki', component: KotkiGame, title: 'Kotki w piwnicy' },
  { path: 'super-vatican-bros', component: SuperVaticanBros, title: 'Super Vatican Bros' },
  { path: 'paproca', component: PaprocaGame, title: 'Paproca' },
  { path: 'flappy-papa', component: FlappyPapaGame, title: 'Flappy Papa' },
  { path: '2137', component: Game2137, title: '2137' },
  { path: 'tnacy-kremowkarz', component: TnacyKremowkarzGame, title: 'Tnący kremówkarz' },
  { path: 'crossy-papa', component: CrossyPapaGame, title: 'Crossy Papa' },
  { path: 'pope-invaders', component: PopeInvadersGame, title: 'Pope Invaders' },
  { path: 'memory-wadowice', component: MemoryWadowice, title: 'Memory: Wadowice' },
  { path: 'pac-papa', component: PacPapaGame, title: 'Pac-Papa' },
  { path: 'bazylika-horror', component: BazylikaHorrorGame, title: 'Kremówka w bazylice' },
  { path: 'waz-watykanski', component: WazWatykanskiGame, title: 'Wąż Watykański' },
  { path: 'kremowkoid', component: KremowkoidGame, title: 'Kremówkoid' },
  { path: 'pielgrzymka', component: PielgrzymkaGame, title: 'Pielgrzymka' },
  { path: 'noc-w-wadowicach', component: NocWadowiceGame, title: '5 nocy w Wadowicach' },
  { path: 'noc-w-wadowicach-2', component: NocWadowice2Game, title: '5 nocy w Wadowicach 2' },
  { path: '**', redirectTo: '' },
];
