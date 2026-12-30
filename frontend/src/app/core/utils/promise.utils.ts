/** Pone una tarea en la cola: empieza cuando termina la anterior, para que las escrituras queden en orden. */
export async function waitForPreviousPromise<T>(previous: Promise<unknown>, task: () => Promise<T> | T): Promise<T> {
  await previous;
  return task();
}
