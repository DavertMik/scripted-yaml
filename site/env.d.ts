// `import text from './file.yml' with { type: 'text' }`, as Bun bundles it.
declare module '*.yml' {
  const text: string;
  export default text;
}
