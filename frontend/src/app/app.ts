import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { invoke } from '@tauri-apps/api/core';

@Component({
  imports: [FormsModule],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly eventName = signal('kickoff');
  protected readonly status = signal('');

  protected async addEvent(): Promise<void> {
    try {
      await invoke('add_event', { name: this.eventName(), value: null });
      this.status.set(`Evento "${this.eventName()}" guardado en la base local.`);
    } catch (err) {
      this.status.set(`Error: ${err}`);
    }
  }
}
