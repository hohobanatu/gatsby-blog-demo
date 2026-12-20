import path from 'node:path';
import ts from 'typescript';
import { inventoryWorkspace, readSourceFiles } from './inventory.js';
import type { InventoryResult } from './inventory.js';
import { loadPatterns } from './patterns.js';
import type {
  AnalysisReport,
  AnalyzeOptions,
  Confidence,
  EvidenceEdge,
  EvidenceNode,
  EvidenceStatus,
  Finding,
  FindingClassification,
  PatternsConfig,
  SourceRef,
  TruthTable,
  TruthTableRow
} from './types.js';
import { correlateRuntime } from './runtime.js';
import { evidenceId, literalHash, shortHash, sourceRef } from './util.js';

interface InternalNode extends EvidenceNode {
  pos: number;
  end: number;
  rawKey?: string;
  rawChannel?: string;
  rawValue?: string;
  rawArgument?: string;
  rawCondition?: string;
  rawFallback?: string;
  rawEffect?: string;
  rawEnv?: string;
  rawHandlerBody?: string;
  handleId?: string;
}

interface HandlerInfo {
  node: InternalNode;
  name: string;
  body: string;
  params: string[];
  file: string;
  pos: number;
  end: number;
}

interface FunctionInfo {
  node: InternalNode;
  fn: ts.Node;
  name: string;
  body: string;
  file: string;
  pos: number;
  end: number;
}

interface TsConfigInfo {
  found: boolean;
  baseUrl?: string;
  paths: Record<string, string[]>;
  resolvedModules: number;
  semanticReferences: number;
  program: boolean;
  typeChecker: boolean;
  options: ts.CompilerOptions;
}

const booleanLiteral = (text: string | undefined): boolean | undefined => {
  if (text === 'true') return true;
  if (text === 'false') return false;
  return undefined;
};

function normalizedExpression(expression: ts.Expression, sourceFile: ts.SourceFile): string {
  return expression.getText(sourceFile).replaceAll('?.', '.').replace(/\s+/g, '');
}

function stringLiteral(node: ts.Node | undefined): string | undefined {
  if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
    return node.text;
  }
  return undefined;
}

function literalText(node: ts.Node | undefined, sourceFile: ts.SourceFile): string | undefined {
  if (!node) return undefined;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true';
  if (node.kind === ts.SyntaxKind.FalseKeyword) return 'false';
  if (ts.isNumericLiteral(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.getText(sourceFile);
  }
  return undefined;
}

function propertyName(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) {
    return node.text;
  }
  return undefined;
}

function containingFunction(node: ts.Node): ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration | undefined {
  let current: ts.Node | undefined = node;
  while (current) {
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current) || ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) {
      return current;
    }
    current = current.parent;
  }
  return undefined;
}

function isFunctionLike(node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node);
}

function functionName(fn: ts.Node): string | undefined {
  const parent = fn.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (parent && ts.isPropertyAssignment(parent)) return propertyName(parent.name);
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  return undefined;
}

function functionParameters(fn: ts.Node): string[] {
  const parameters = (fn as { parameters?: ts.NodeArray<ts.ParameterDeclaration> }).parameters;
  if (!parameters) return [];
  return parameters
    .map((parameter) => ts.isIdentifier(parameter.name) ? parameter.name.text : undefined)
    .filter((name: string | undefined): name is string => Boolean(name));
}

function functionBody(fn: ts.Node, sourceFile: ts.SourceFile): string {
  const body = (fn as { body?: ts.Node }).body;
  return body ? body.getText(sourceFile) : '';
}

class ExtractionBuilder {
  readonly nodes: InternalNode[] = [];
  readonly edges: EvidenceEdge[] = [];
  readonly handlers: HandlerInfo[] = [];
  readonly functions: FunctionInfo[] = [];
  readonly sourceNodes = new Map<string, InternalNode>();
  semanticReferenceCount = 0;
  semanticCapReached = false;
  functionCapReached = false;

  constructor(
    readonly root: string,
    readonly checker: ts.TypeChecker | undefined,
    readonly maxSemanticReferences = 5000,
    readonly maxFunctionSummaries = 2000
  ) {}

  addNode(
    role: string,
    symbol: string,
    ref: SourceRef,
    pos: number,
    end: number,
    options: Partial<InternalNode> = {}
  ): InternalNode {
    const node: InternalNode = {
      id: evidenceId(role, `${ref.file}:${pos}:${symbol}`),
      role,
      symbol,
      ref,
      pos,
      end,
      confidence: options.confidence ?? 'high',
      status: options.status ?? 'proven',
      ...options
    };
    this.nodes.push(node);
    return node;
  }

  addFunctionSummary(fn: ts.Node, sourceFile: ts.SourceFile, sourceNode: InternalNode): void {
    if (!isFunctionLike(fn)) return;
    const name = functionName(fn);
    if (!name) return;
    const file = sourceNode.ref.file;
    const start = fn.getStart(sourceFile);
    if (this.functions.some((candidate) => candidate.file === file && candidate.pos === start)) return;
    if (this.functions.length >= this.maxFunctionSummaries) {
      this.functionCapReached = true;
      return;
    }
    const summary = this.addNode('function-summary', name, sourceRef(file, sourceFile.text, start), start, fn.end, {
      boundName: name,
      status: 'proven',
      confidence: 'medium'
    });
    this.addEdge(sourceNode, summary, 'function-summary', 'proven', 'medium');
    this.functions.push({
      node: summary,
      fn,
      name,
      body: functionBody(fn, sourceFile),
      file,
      pos: start,
      end: fn.end
    });
  }

  addSemanticReference(call: ts.CallExpression, sourceNode: InternalNode): void {
    if (!this.checker) return;
    let symbol = this.checker.getSymbolAtLocation(call.expression);
    if (!symbol && ts.isPropertyAccessExpression(call.expression)) {
      symbol = this.checker.getSymbolAtLocation(call.expression.name);
    }
    if (!symbol) return;
    if ((symbol.flags & ts.SymbolFlags.Alias) !== 0) {
      try {
        symbol = this.checker.getAliasedSymbol(symbol);
      } catch {
        return;
      }
    }
    const declaration = symbol.declarations?.[0];
    if (!declaration) return;
    const declarationSource = declaration.getSourceFile();
    const relative = path.relative(this.root, declarationSource.fileName).replaceAll(path.sep, '/');
    const target = this.sourceNodes.get(relative);
    if (!target) return;
    if (this.semanticReferenceCount >= this.maxSemanticReferences) {
      this.semanticCapReached = true;
      return;
    }
    this.semanticReferenceCount += 1;
    const start = declaration.getStart(declarationSource);
    const ref = sourceRef(relative, declarationSource.text, start);
    const id = evidenceId('semantic-symbol', `${relative}:${start}:${symbol.name}`);
    let semantic = this.nodes.find((node) => node.id === id);
    if (!semantic) {
      semantic = this.addNode('semantic-symbol', symbol.name, ref, start, declaration.end, {
        status: 'proven',
        confidence: 'medium'
      });
    }
    this.addEdge(sourceNode, semantic, 'semantic-reference', 'proven', 'medium');
    this.addEdge(semantic, target, 'semantic-declaration', 'proven', 'medium');

    let functionNode: ts.Node | undefined = isFunctionLike(declaration) ? declaration : undefined;
    if (!functionNode && ts.isVariableDeclaration(declaration) && declaration.initializer && isFunctionLike(declaration.initializer)) {
      functionNode = declaration.initializer;
    }
    if (!functionNode && ts.isPropertyAssignment(declaration) && isFunctionLike(declaration.initializer)) {
      functionNode = declaration.initializer;
    }
    const functionStart = functionNode?.getStart(declarationSource);
    const summary = functionNode
      ? this.functions.find((candidate) => candidate.fn === functionNode || (candidate.file === relative && candidate.pos === functionStart))
      : undefined;
    if (!summary || !functionNode) return;
    const callSource = call.getSourceFile();
    const callStart = call.getStart(callSource);
    const callSite = this.addNode('function-call', symbol.name, sourceRef(sourceNode.ref.file, callSource.text, callStart), callStart, call.end, {
      boundName: symbol.name,
      status: 'proven',
      confidence: 'medium'
    });
    this.addEdge(sourceNode, callSite, 'function-call', 'proven', 'medium');
    this.addEdge(callSite, summary.node, 'data-flow-call', 'proven', 'medium');
  }

  addEdge(from: InternalNode, to: InternalNode, kind: string, status: EvidenceStatus = 'proven', confidence: Confidence = 'high'): void {
    if (from.id === to.id) return;
    const edge: EvidenceEdge = {
      id: evidenceId('edge', `${from.id}:${to.id}:${kind}`),
      from: from.id,
      to: to.id,
      kind,
      symbol: kind,
      ref: from.ref,
      confidence,
      status
    };
    if (!this.edges.some((candidate) => candidate.id === edge.id)) this.edges.push(edge);
  }
}

function addSourceFileNodes(builder: ExtractionBuilder, inventory: InventoryResult): void {
  for (const file of inventory.files) {
    const node = builder.addNode('source-file', file, { file, line: 1, column: 1 }, 0, 0, { status: 'proven' });
    builder.sourceNodes.set(file, node);
  }
}

function registerFunctionSummaries(builder: ExtractionBuilder, file: string, sourceFile: ts.SourceFile): void {
  const sourceNode = builder.sourceNodes.get(file);
  if (!sourceNode) return;
  const visit = (node: ts.Node): void => {
    if (isFunctionLike(node)) builder.addFunctionSummary(node, sourceFile, sourceNode);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

function resolveModule(
  specifier: string,
  containingFile: string,
  root: string,
  config: TsConfigInfo,
  knownFiles: Set<string>
): string | undefined {
  const candidates: string[] = [];
  if (specifier.startsWith('.')) {
    candidates.push(path.resolve(root, path.dirname(containingFile), specifier));
  } else {
    for (const [pattern, replacements] of Object.entries(config.paths)) {
      const star = pattern.indexOf('*');
      if (star < 0) {
        if (pattern === specifier && replacements[0]) {
          candidates.push(path.resolve(root, config.baseUrl ?? '.', replacements[0]));
        }
        continue;
      }
      const prefix = pattern.slice(0, star);
      const suffix = pattern.slice(star + 1);
      if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue;
      const matched = specifier.slice(prefix.length, specifier.length - suffix.length);
      for (const replacement of replacements) {
        candidates.push(path.resolve(root, config.baseUrl ?? '.', replacement.replace('*', matched)));
      }
    }
  }
  const extensions = ['', '.ts', '.tsx', '.js', '.jsx', '.mts', '.cts'];
  for (const candidate of candidates) {
    for (const extension of extensions) {
      const withExtension = candidate + extension;
      const relative = path.relative(root, withExtension).replaceAll(path.sep, '/');
      if (knownFiles.has(relative)) return relative;
      for (const indexExtension of ['.ts', '.tsx', '.js', '.jsx']) {
        const indexRelative = path.relative(root, path.join(withExtension, `index${indexExtension}`)).replaceAll(path.sep, '/');
        if (knownFiles.has(indexRelative)) return indexRelative;
      }
    }
  }
  return undefined;
}

async function loadTsConfig(root: string): Promise<TsConfigInfo> {
  const configPath = path.join(root, 'tsconfig.json');
  const defaults: TsConfigInfo = {
    found: false,
    paths: {},
    resolvedModules: 0,
    semanticReferences: 0,
    program: false,
    typeChecker: false,
    options: {}
  };
  try {
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    if (read.error) return defaults;
    const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root);
    return {
      found: true,
      baseUrl: parsed.options.baseUrl,
      paths: (parsed.options.paths ?? {}) as Record<string, string[]>,
      resolvedModules: 0,
      semanticReferences: 0,
      program: false,
      typeChecker: false,
      options: parsed.options
    };
  } catch {
    return defaults;
  }
}

function createSemanticProgram(inventory: InventoryResult, tsConfig: TsConfigInfo): ts.Program {
  const options: ts.CompilerOptions = {
    ...tsConfig.options,
    noEmit: true,
    allowJs: true,
    skipLibCheck: true,
    types: [],
    baseUrl: inventory.root,
    paths: tsConfig.paths,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX
  };
  return ts.createProgram({
    rootNames: inventory.files.map((file) => path.join(inventory.root, file)),
    options
  });
}

function extractFile(
  builder: ExtractionBuilder,
  file: string,
  sourceFile: ts.SourceFile,
  root: string,
  config: PatternsConfig,
  tsConfig: TsConfigInfo,
  knownFiles: Set<string>
): void {
  const text = sourceFile.text;
  const sourceNode = builder.sourceNodes.get(file);
  if (!sourceNode) throw new Error(`Missing source node for ${file}`);
  const compiledPatterns = config.callPatterns.map((rule) => ({ role: rule.role, regex: new RegExp(rule.regex) }));

  const refAt = (node: ts.Node): SourceRef => sourceRef(file, text, node.getStart(sourceFile));

  const visit = (node: ts.Node): void => {
    if (isFunctionLike(node)) builder.addFunctionSummary(node, sourceFile, sourceNode);
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = stringLiteral(node.moduleSpecifier);
      if (specifier) {
        const resolved = resolveModule(specifier, file, root, tsConfig, knownFiles);
        if (resolved) {
          const target = builder.sourceNodes.get(resolved);
          if (target) builder.addEdge(sourceNode, target, ts.isExportDeclaration(node) ? 're-export' : 'import');
        }
      }
    }

    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.initializer && ts.isCallExpression(node.initializer)) {
      const initializer = node.initializer;
      if (ts.isIdentifier(initializer.expression) && config.stateHooks.includes(initializer.expression.text)) {
        const stateElement = node.name.elements[0];
        const setterElement = node.name.elements[1];
        if (stateElement && ts.isBindingElement(stateElement) && ts.isIdentifier(stateElement.name) && setterElement && ts.isBindingElement(setterElement) && ts.isIdentifier(setterElement.name)) {
          const argument = initializer.arguments[0];
          const rawDefault = literalText(argument, sourceFile);
          const defaultValue = booleanLiteral(rawDefault);
          const stateNode = builder.addNode('ui-state', stateElement.name.text, refAt(node), node.getStart(sourceFile), node.end, {
            boundName: stateElement.name.text,
            setterName: setterElement.name.text,
            defaultValue,
            literalHash: rawDefault !== undefined && defaultValue === undefined ? literalHash(rawDefault) : undefined,
            status: 'proven'
          });
          builder.addEdge(sourceNode, stateNode, 'controlled-input');
        }
      }
    }

    if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer) {
      const initializer = node.initializer;
      if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) {
        const name = propertyName(ts.isVariableDeclaration(node) ? node.name : node.name);
        if (name) {
          const handlerNode = builder.addNode('event-handler', name, refAt(node), node.getStart(sourceFile), node.end, { status: 'proven' });
          builder.handlers.push({
            node: handlerNode,
            name,
            body: functionBody(initializer, sourceFile),
            params: functionParameters(initializer),
            file,
            pos: node.getStart(sourceFile),
            end: node.end
          });
          builder.addEdge(sourceNode, handlerNode, 'event-handler');
        }
      }
    }

    if (ts.isCallExpression(node)) {
      builder.addSemanticReference(node, sourceNode);
      const expression = normalizedExpression(node.expression, sourceFile);
      for (const pattern of compiledPatterns) {
        const match = pattern.regex.exec(expression);
        if (!match) continue;
        const groups = match.groups ?? {};
        const firstArgument = node.arguments[0];
        const secondArgument = node.arguments[1];
        const rawString = stringLiteral(firstArgument);
        const handler = containingFunction(node);
        const handlerName = handler ? functionName(handler) : undefined;

        if (pattern.role === 'ui-call') {
          const bridge = groups.bridge ?? 'window';
          const method = groups.method ?? expression;
          const role = method.startsWith('get') ? 'ui-readback' : 'ui-call';
          const rawArgument = firstArgument?.getText(sourceFile) ?? '';
          const uiNode = builder.addNode(role, `${bridge}.${method}`, refAt(node), node.getStart(sourceFile), node.end, {
            rawArgument,
            status: 'proven'
          });
          const handlerNode = handlerName
            ? builder.handlers.find((candidate) => candidate.file === file && candidate.name === handlerName)?.node
            : undefined;
          builder.addEdge(handlerNode ?? sourceNode, uiNode, role === 'ui-readback' ? 'reverse-ui-readback' : 'event-handler');
          continue;
        }

        if (pattern.role === 'preload-invoke') {
          const property = node.parent && ts.isArrowFunction(node.parent) && ts.isPropertyAssignment(node.parent.parent)
            ? node.parent.parent
            : undefined;
          const method = property ? propertyName(property.name) : undefined;
          if (rawString !== undefined && method) {
            const preloadNode = builder.addNode('preload-method', method, refAt(node), node.getStart(sourceFile), node.end, {
              rawChannel: rawString,
              literalHash: literalHash(rawString),
              status: 'proven'
            });
            builder.addEdge(sourceNode, preloadNode, 'preload-bridge');
          } else {
            const dynamicNode = builder.addNode('dynamic-ipc', method ?? 'invoke', refAt(node), node.getStart(sourceFile), node.end, {
              rawChannel: firstArgument?.getText(sourceFile),
              status: 'dynamic',
              confidence: 'low'
            });
            builder.addEdge(sourceNode, dynamicNode, 'dynamic-ipc', 'dynamic', 'low');
          }
          continue;
        }

        if (pattern.role === 'main-handle') {
          if (rawString !== undefined) {
            const handleNode = builder.addNode('ipc-handle', 'handle', refAt(node), node.getStart(sourceFile), node.end, {
              rawChannel: rawString,
              rawHandlerBody: node.arguments[1]?.getText(sourceFile) ?? '',
              literalHash: literalHash(rawString),
              status: 'proven'
            });
            builder.addEdge(sourceNode, handleNode, 'ipc-registration');
          }
          continue;
        }

        if (pattern.role === 'config-write' || pattern.role === 'config-update') {
          if (pattern.role === 'config-update' && firstArgument && ts.isObjectLiteralExpression(firstArgument)) {
            for (const property of firstArgument.properties) {
              if (!ts.isPropertyAssignment(property)) continue;
              const key = propertyName(property.name);
              if (!key) continue;
              const writeNode = builder.addNode('config-write', 'update', refAt(property), property.getStart(sourceFile), property.end, {
                rawKey: key,
                rawValue: property.initializer.getText(sourceFile),
                literalHash: literalHash(key),
                status: 'proven'
              });
              builder.addEdge(sourceNode, writeNode, 'config-write');
            }
          } else if (rawString !== undefined) {
            const writeNode = builder.addNode('config-write', 'set', refAt(node), node.getStart(sourceFile), node.end, {
              rawKey: rawString,
              rawValue: secondArgument?.getText(sourceFile) ?? '',
              literalHash: literalHash(rawString),
              status: 'proven'
            });
            builder.addEdge(sourceNode, writeNode, 'config-write');
          } else if (firstArgument) {
            const writeNode = builder.addNode('config-write', 'set', refAt(node), node.getStart(sourceFile), node.end, {
              rawValue: secondArgument?.getText(sourceFile) ?? '',
              literalHash: shortHash(`expression:${firstArgument.getText(sourceFile)}`),
              status: 'dynamic',
              confidence: 'low'
            });
            builder.addEdge(sourceNode, writeNode, 'config-write', 'dynamic', 'low');
          }
          continue;
        }

        if (pattern.role === 'config-read') {
          if (rawString !== undefined) {
            const parentDeclaration = node.parent && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
              ? node.parent.name.text
              : undefined;
            const rawFallback = secondArgument?.getText(sourceFile);
            const fallbackBoolean = booleanLiteral(rawFallback);
            const readNode = builder.addNode('config-read', parentDeclaration ?? 'get', refAt(node), node.getStart(sourceFile), node.end, {
              boundName: parentDeclaration,
              rawKey: rawString,
              rawFallback,
              defaultValue: fallbackBoolean,
              literalHash: literalHash(rawString),
              status: 'proven'
            });
            builder.addEdge(sourceNode, readNode, 'config-read');
          }
          continue;
        }

        if (pattern.role === 'config-load') {
          const loadNode = builder.addNode('config-load', 'load', refAt(node), node.getStart(sourceFile), node.end, { status: 'proven' });
          builder.addEdge(sourceNode, loadNode, 'persistence-load');
          continue;
        }

        if (pattern.role === 'bridge-expose' && rawString !== undefined) {
          const exposeNode = builder.addNode('preload-expose', 'expose', refAt(node), node.getStart(sourceFile), node.end, {
            rawChannel: rawString,
            literalHash: literalHash(rawString),
            status: 'proven'
          });
          builder.addEdge(sourceNode, exposeNode, 'preload-bridge');
          const exposed = secondArgument?.getText(sourceFile) ?? '';
          if (/\bipcRenderer\b/.test(exposed) && !exposed.includes('=>')) {
            const unsafeNode = builder.addNode('unsafe-exposure', 'contextBridge', refAt(node), node.getStart(sourceFile), node.end, {
              status: 'proven',
              confidence: 'high'
            });
            builder.addEdge(exposeNode, unsafeNode, 'unsafe-bridge-exposure');
          }
        }
      }
    }

    if (ts.isIfStatement(node)) {
      const condition = node.expression.getText(sourceFile);
      const unreachable = /(?:^|[^A-Za-z0-9_])false(?:[^A-Za-z0-9_]|$)/.test(condition);
      const branchNode = builder.addNode('runtime-branch', 'if', refAt(node), node.getStart(sourceFile), node.end, {
        rawCondition: condition,
        literalHash: shortHash(condition),
        status: unreachable ? 'unreachable' : 'conditional',
        confidence: unreachable ? 'high' : 'medium'
      });
      builder.addEdge(sourceNode, branchNode, 'execution-branch', unreachable ? 'unreachable' : 'conditional', unreachable ? 'high' : 'medium');
    }

    if (ts.isSwitchStatement(node)) {
      const branchNode = builder.addNode('runtime-branch', 'switch', refAt(node), node.getStart(sourceFile), node.end, {
        rawCondition: node.expression.getText(sourceFile),
        status: 'conditional',
        confidence: 'medium'
      });
      builder.addEdge(sourceNode, branchNode, 'execution-branch', 'conditional', 'medium');
    }

    if (ts.isPropertyAccessExpression(node) && normalizedExpression(node, sourceFile).startsWith('process.env.')) {
      const envName = node.name.text;
      const envNode = builder.addNode('env-override', envName, refAt(node), node.getStart(sourceFile), node.end, {
        rawEnv: envName,
        literalHash: literalHash(envName),
        status: 'conditional',
        confidence: 'medium'
      });
      builder.addEdge(sourceNode, envNode, 'environment-override', 'conditional', 'medium');
    }

    if (ts.isPropertyAssignment(node) && propertyName(node.name) === 'effect') {
      const effect = stringLiteral(node.initializer);
      if (effect !== undefined) {
        const effectNode = builder.addNode('effect', 'effect', refAt(node), node.getStart(sourceFile), node.end, {
          rawEffect: effect,
          literalHash: literalHash(effect),
          status: 'proven'
        });
        builder.addEdge(sourceNode, effectNode, 'observable-effect');
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
}

function methodOf(node: InternalNode): string {
  return node.symbol.includes('.') ? node.symbol.slice(node.symbol.lastIndexOf('.') + 1) : node.symbol;
}

function handleFor(node: InternalNode, nodes: InternalNode[]): InternalNode | undefined {
  return nodes
    .filter((candidate) => candidate.role === 'ipc-handle' && candidate.ref.file === node.ref.file && candidate.pos <= node.pos && candidate.end >= node.end)
    .sort((left, right) => (left.end - left.pos) - (right.end - right.pos))[0];
}

function finalizeReadRoles(builder: ExtractionBuilder): void {
  for (const node of builder.nodes.filter((candidate) => candidate.role === 'config-read')) {
    const handle = handleFor(node, builder.nodes);
    node.role = handle ? 'ui-readback' : 'runtime-read';
    const edge = builder.edges.find((candidate) => candidate.to === node.id);
    if (edge) edge.kind = handle ? 'reverse-ui-readback' : 'runtime-read';
  }
}

function addDataFlowEdges(builder: ExtractionBuilder): void {
  for (const fn of builder.functions) {
    for (const node of builder.nodes) {
      if (node.ref.file !== fn.file || node.pos < fn.pos || node.end > fn.end) continue;
      if (!['config-write', 'runtime-read', 'ui-readback', 'ui-call'].includes(node.role)) continue;
      const kind = node.role === 'config-write' ? 'data-flow-write' : node.role === 'ui-call' ? 'data-flow-input' : 'data-flow-read';
      builder.addEdge(fn.node, node, kind, node.status === 'dynamic' ? 'dynamic' : 'proven', node.status === 'dynamic' ? 'low' : 'medium');
    }
  }
  for (const call of builder.nodes.filter((node) => node.role === 'function-call')) {
    const handle = handleFor(call, builder.nodes);
    if (!handle) continue;
    call.handleId = handle.id;
    builder.addEdge(handle, call, 'main-handler');
  }
}

function hasDataFlowWrite(handle: InternalNode, builder: ExtractionBuilder, configWrites: InternalNode[]): boolean {
  if (configWrites.some((write) => write.handleId === handle.id)) return true;
  return builder.nodes
    .filter((node) => node.role === 'function-call' && node.handleId === handle.id)
    .some((call) => {
      const summaryEdge = builder.edges.find((edge) => edge.from === call.id && edge.kind === 'data-flow-call');
      if (!summaryEdge) return false;
      return configWrites.some((write) => builder.edges.some((edge) =>
        edge.from === summaryEdge.to && edge.kind === 'data-flow-write' && edge.to === write.id
      ));
    });
}

function publicNode(node: InternalNode): EvidenceNode {
  const {
    pos: _pos,
    end: _end,
    rawKey: _rawKey,
    rawChannel: _rawChannel,
    rawValue: _rawValue,
    rawArgument: _rawArgument,
    rawCondition: _rawCondition,
    rawFallback: _rawFallback,
    rawEffect: _rawEffect,
    rawEnv: _rawEnv,
    rawHandlerBody: _rawHandlerBody,
    handleId: _handleId,
    ...publicValue
  } = node;
  return publicValue;
}

function finding(
  builder: ExtractionBuilder,
  category: string,
  status: EvidenceStatus,
  classification: FindingClassification,
  confidence: Confidence,
  message: string,
  recommendedTest: string,
  chain: string[],
  nodes: InternalNode[]
): Finding {
  const ref = nodes[0]?.ref ?? { file: '', line: 1, column: 1 };
  const id = evidenceId('finding', `${category}:${ref.file}:${ref.line}:${ref.column}:${chain.join('>')}`);
  return {
    id,
    category,
    status,
    classification,
    confidence,
    message,
    recommendedTest,
    chain,
    shortestBrokenChain: nodes.map((node) => node.id),
    evidenceIds: [...new Set([...nodes.map((node) => node.id), ...builder.edges.filter((edge) => nodes.some((node) => node.id === edge.from || node.id === edge.to)).map((edge) => edge.id)])],
    ref
  };
}

const recommendedTests: Record<string, string> = {
  'no-op-handler': 'Invoke the controlled input and assert that the preload bridge is called.',
  'missing-ipc-binding': 'Invoke the controlled input and assert that a preload method and main IPC handler receive the request.',
  'mismatched-key': 'Compare the invoked channel with the registered main handler channel.',
  'inverted-value': 'Send both boolean values and assert that the persisted value equals the requested value.',
  'lost-false': 'Send false and assert that false survives the complete write and readback path.',
  'stale-load-overrides-recent-save': 'Save a value and then reload persistence before reading it; assert the saved value remains effective.',
  'changed-default': 'Compare the renderer initial value with the main-process fallback for the same setting.',
  'environment-override': 'Set the environment override and assert whether it changes the effective runtime value.',
  'hidden-gate': 'Exercise the guarded branch with the gate both enabled and disabled.',
  'ignored-runtime-read': 'Write the setting and assert that the runtime reads the same key.',
  'stale-ui-after-failed-save': 'Reject the save and assert that the renderer restores the last confirmed value.',
  'orphaned-duplicate-setting': 'Write the setting once and assert that no duplicate writer changes the same key.',
  'missing-config-write': 'Invoke the control and assert that the main handler persists a value.',
  'restart-required': 'Restart the main process after saving and assert that the runtime read observes the saved value.',
  'unsafe-context-bridge': 'Attempt to access raw Electron IPC APIs through the exposed bridge and assert that they are unavailable.',
  'missing-sender-validation': 'Send IPC from an untrusted frame and assert that the privileged handler rejects it.',
  'unknown-dynamic': 'Provide a deterministic channel at runtime and assert the corresponding main handler.'
};

function deriveFindings(builder: ExtractionBuilder, inventory: InventoryResult, config: PatternsConfig): Finding[] {
  const nodes = builder.nodes;
  const findings: Finding[] = [];
  const add = (value: Finding): void => {
    if (!findings.some((candidate) => candidate.id === value.id)) findings.push(value);
  };
  const missingStatus = (): EvidenceStatus => inventory.truncated || inventory.cancelled ? 'unknown' : 'proven';
  const superseded = new RegExp(config.supersededPattern, 'i');

  for (const handler of builder.handlers) {
    const state = nodes.find((node) => node.ref.file === handler.file && node.setterName && handler.body.includes(`${node.setterName}(`));
    if (state?.setterName && !/\bwindow\b/.test(handler.body) && !handler.body.includes('ipcRenderer')) {
      add(finding(builder, 'no-op-handler', 'proven', 'genuine-bug', 'high',
        'The event handler updates UI state but contains no preload or IPC call.',
        recommendedTests['no-op-handler'] ?? 'Exercise the event handler.', ['controlled-input', 'event-handler'], [state, handler.node]));
    }
    const catchMatch = /catch\s*\{([\s\S]*?)\}/.exec(handler.body);
    const parameter = handler.params[0];
    if (catchMatch && state?.setterName && parameter) {
      const catchBody = catchMatch[1] ?? '';
      if (catchBody.includes(`${state.setterName}(${parameter})`) && !catchBody.includes('await') && !catchBody.includes('get')) {
        add(finding(builder, 'stale-ui-after-failed-save', 'proven', 'genuine-bug', 'high',
          'The failure path restores the requested value instead of the last confirmed value.',
          recommendedTests['stale-ui-after-failed-save'] ?? 'Reject the save and inspect UI state.', ['event-handler', 'reverse-ui-readback'], [handler.node, state]));
      }
    }
  }

  const preloadMethods = nodes.filter((node) => node.role === 'preload-method');
  const handles = nodes.filter((node) => node.role === 'ipc-handle');
  const uiCalls = nodes.filter((node) => node.role === 'ui-call');
  const configWrites = nodes.filter((node) => node.role === 'config-write');
  const runtimeReads = nodes.filter((node) => node.role === 'runtime-read');
  const allReads = nodes.filter((node) => node.role === 'runtime-read' || node.role === 'ui-readback');
  const envOverrides = nodes.filter((node) => node.role === 'env-override');
  const branches = nodes.filter((node) => node.role === 'runtime-branch');
  const effects = nodes.filter((node) => node.role === 'effect');

  for (const node of nodes) {
    if (node.role === 'config-write' || node.role === 'config-read' || node.role === 'runtime-read' || node.role === 'ui-readback' || node.role === 'config-load') {
      const handle = handleFor(node, nodes);
      if (handle) {
        node.handleId = handle.id;
        builder.addEdge(handle, node, 'main-handler');
      }
    }
  }

  for (const exposure of nodes.filter((node) => node.role === 'unsafe-exposure')) {
    add(finding(builder, 'unsafe-context-bridge', 'proven', 'genuine-bug', 'high',
      'The preload bridge exposes raw Electron IPC capabilities instead of a narrow wrapper.',
      recommendedTests['unsafe-context-bridge'] ?? 'Assert that raw IPC APIs are not exposed.', ['preload-bridge', 'unsafe-exposure'], [exposure]));
  }

  for (const handle of handles) {
    const hasPrivilegedWrite = hasDataFlowWrite(handle, builder, configWrites);
    const validatesSender = /validateSender|senderFrame|\.sender\b/.test(handle.rawHandlerBody ?? '');
    if (hasPrivilegedWrite && !validatesSender) {
      add(finding(builder, 'missing-sender-validation', 'proven', 'genuine-bug', 'high',
        'A privileged IPC handler does not validate the message sender.',
        recommendedTests['missing-sender-validation'] ?? 'Reject untrusted IPC senders.', ['ipc-registration', 'main-handler', 'config-write'], [handle, ...configWrites.filter((write) => write.handleId === handle.id)]));
    }
  }

  for (const preload of preloadMethods) {
    const exposures = nodes.filter((node) => node.role === 'preload-expose' && node.ref.file === preload.ref.file);
    for (const exposure of exposures) builder.addEdge(exposure, preload, 'preload-bridge');
    if (preload.rawChannel === undefined) continue;
    const matchingHandles = handles.filter((handle) => handle.rawChannel === preload.rawChannel);
    for (const handle of matchingHandles) builder.addEdge(preload, handle, 'ipc-channel');
    if (matchingHandles.length === 0) {
      const category = handles.length > 0 ? 'mismatched-key' : 'missing-ipc-binding';
      add(finding(builder, category, matchingHandles.length > 0 ? 'contradicted' : missingStatus(), 'genuine-bug', 'high',
        matchingHandles.length > 0 ? 'The preload channel has no exact main-handler registration.' : 'The preload method has no main-handler registration.',
        recommendedTests[category] ?? 'Exercise the IPC path.', ['preload-bridge', 'ipc-channel', 'main-handler'], [preload, ...matchingHandles]));
    }
  }

  for (const uiCall of uiCalls) {
    const method = methodOf(uiCall);
    const matchingPreload = preloadMethods.filter((preload) => preload.symbol === method);
    const matchingDynamic = nodes.filter((node) => node.role === 'dynamic-ipc' && node.symbol === method);
    for (const preload of matchingPreload) builder.addEdge(uiCall, preload, 'bridge-call');
    for (const dynamic of matchingDynamic) builder.addEdge(uiCall, dynamic, 'dynamic-ipc', 'dynamic', 'low');
    if (matchingPreload.length === 0 && matchingDynamic.length === 0) {
      add(finding(builder, 'missing-ipc-binding', missingStatus(), 'genuine-bug', 'high',
        'The renderer call has no matching preload method in the inventoried workspace.',
        recommendedTests['missing-ipc-binding'] ?? 'Exercise the renderer-to-preload path.', ['controlled-input', 'event-handler', 'preload-bridge'], [uiCall]));
    }
  }

  for (const dynamic of nodes.filter((node) => node.role === 'dynamic-ipc')) {
    add(finding(builder, 'unknown-dynamic', 'dynamic', 'unknown', 'low',
      'The IPC channel is computed dynamically, so static channel matching is not possible.',
      recommendedTests['unknown-dynamic'] ?? 'Supply a deterministic channel at runtime.', ['preload-bridge', 'ipc-channel'], [dynamic]));
  }
  for (const write of configWrites.filter((node) => node.status === 'dynamic')) {
    add(finding(builder, 'unknown-dynamic', 'dynamic', 'unknown', 'low',
      'A persistence key is computed dynamically, so static key matching is not possible.',
      recommendedTests['unknown-dynamic'] ?? 'Supply a deterministic setting key at runtime.', ['config-write', 'persistence'], [write]));
  }

  const writesByHandleAndKey = new Map<string, InternalNode[]>();
  for (const write of configWrites) {
    if (!write.rawKey) continue;
    const key = `${write.handleId ?? 'none'}:${write.rawKey}`;
    const group = writesByHandleAndKey.get(key) ?? [];
    group.push(write);
    writesByHandleAndKey.set(key, group);
  }
  for (const group of writesByHandleAndKey.values()) {
    if (group.length > 1) {
      add(finding(builder, 'orphaned-duplicate-setting', 'proven', 'genuine-bug', 'high',
        'Multiple writers in one IPC handler target the same persistence key.',
        recommendedTests['orphaned-duplicate-setting'] ?? 'Inspect duplicate writes for the setting.', ['main-handler', 'config-write', 'persistence'], group));
    }
  }

  for (const handle of handles) {
    const matchingPreload = preloadMethods.find((preload) => preload.rawChannel === handle.rawChannel);
    const relatedUiCall = uiCalls.find((uiCall) => matchingPreload && methodOf(uiCall) === matchingPreload.symbol);
    if (relatedUiCall && matchingPreload?.symbol.startsWith('set') && !hasDataFlowWrite(handle, builder, configWrites)) {
      add(finding(builder, 'missing-config-write', missingStatus(), 'genuine-bug', 'high',
        'The main handler does not persist the requested value.',
        recommendedTests['missing-config-write'] ?? 'Assert the persistence write.', ['ipc-channel', 'main-handler', 'config-write'], [handle]));
    }
  }

  for (const write of configWrites) {
    const handle = write.handleId ? nodes.find((node) => node.id === write.handleId) : undefined;
    if (handle) {
      const laterLoad = nodes.find((node) => node.role === 'config-load' && node.ref.file === write.ref.file && node.handleId === handle.id && node.pos > write.pos);
      if (laterLoad) {
        add(finding(builder, 'stale-load-overrides-recent-save', 'proven', 'genuine-bug', 'high',
          'A persistence load occurs after the handler write and can overwrite the recent save.',
          recommendedTests['stale-load-overrides-recent-save'] ?? 'Save and reload before reading.', ['main-handler', 'config-write', 'persistence'], [write, laterLoad]));
      }
      const matchingPreload = preloadMethods.find((preload) => preload.rawChannel === handle.rawChannel);
      const relatedUiCall = uiCalls.find((uiCall) => matchingPreload && methodOf(uiCall) === matchingPreload.symbol);
      if (relatedUiCall) {
        const requested = relatedUiCall.rawArgument ?? '';
        const value = write.rawValue ?? '';
        if ((value.startsWith('!') && /^[A-Za-z_$][\w$]*$/.test(requested)) || (booleanLiteral(value) !== undefined && booleanLiteral(value) !== booleanLiteral(requested) && booleanLiteral(requested) === undefined)) {
          const category = value === 'false' ? 'lost-false' : 'inverted-value';
          add(finding(builder, category, 'proven', 'genuine-bug', 'high',
            value === 'false' ? 'The handler replaces the requested value with false.' : 'The handler transforms the requested boolean value.',
            recommendedTests[category] ?? 'Send both boolean values.', ['event-handler', 'ipc-channel', 'main-handler', 'config-write'], [relatedUiCall, write]));
        }
      }
    }

    const key = write.rawKey;
    if (!key) continue;
    const matchingReads = runtimeReads.filter((read) => read.rawKey === key);
    for (const read of matchingReads) builder.addEdge(write, read, 'persistence');
    if (matchingReads.length > 0) {
      const crossModuleRead = matchingReads.some((read) => read.ref.file !== write.ref.file);
      const laterLoad = nodes.some((node) => node.role === 'config-load' && node.ref.file === write.ref.file && node.pos > write.pos);
      if (crossModuleRead && !laterLoad) {
        add(finding(builder, 'restart-required', 'conditional', 'restart-required', 'medium',
          'The runtime read is in another module; a saved value may require a main-process restart to become effective.',
          recommendedTests['restart-required'] ?? 'Restart and verify the runtime read.', ['config-write', 'persistence', 'runtime-read', 'execution-branch'], [write, ...matchingReads]));
      }
    }
    if (matchingReads.length === 0) {
      const fileEnv = envOverrides;
      if (fileEnv.length > 0) {
        add(finding(builder, 'environment-override', 'conditional', 'feature-gated', 'medium',
          'The persisted key has no matching runtime read; an environment override is present.',
          recommendedTests['environment-override'] ?? 'Test the environment override.', ['config-write', 'environment-override', 'runtime-read'], [write, ...fileEnv]));
      } else if (superseded.test(key)) {
        add(finding(builder, 'superseded-control', 'inferred', 'superseded', 'low',
          'The persistence key matches a configured superseded-control pattern.',
          'Confirm that the control is intentionally retired.', ['config-write', 'persistence'], [write]));
      } else {
        add(finding(builder, 'ignored-runtime-read', 'proven', 'genuine-bug', 'high',
          'The persistence key has no matching runtime read in the inventoried workspace.',
          recommendedTests['ignored-runtime-read'] ?? 'Assert the runtime read key.', ['config-write', 'persistence', 'runtime-read'], [write]));
      }
    }
  }

  for (const state of nodes.filter((node) => node.role === 'ui-state' && typeof node.defaultValue === 'boolean')) {
    const handler = builder.handlers.find((candidate) => candidate.file === state.ref.file && state.setterName && candidate.body.includes(`${state.setterName}(`));
    const uiCall = handler ? uiCalls.find((call) => call.ref.file === handler.file && call.pos >= handler.pos && call.end <= handler.end) : undefined;
    const preload = uiCall ? preloadMethods.find((candidate) => candidate.symbol === methodOf(uiCall)) : undefined;
    const handle = preload ? handles.find((candidate) => candidate.rawChannel === preload.rawChannel) : undefined;
    const writes = handle ? configWrites.filter((candidate) => candidate.handleId === handle.id) : [];
    for (const write of writes) {
      const reads = allReads.filter((read) => read.rawKey === write.rawKey && typeof read.defaultValue === 'boolean');
      for (const read of reads) {
        if (read.defaultValue !== state.defaultValue) {
          add(finding(builder, 'changed-default', 'contradicted', 'genuine-bug', 'high',
            'The renderer initial value and persistence fallback disagree.',
            recommendedTests['changed-default'] ?? 'Compare renderer and main defaults.', ['controlled-input', 'persistence', 'runtime-read'], [state, read]));
        }
      }
    }
  }

  for (const branch of branches) {
    if (branch.status === 'unreachable' || /(?:^|[^A-Za-z0-9_])false(?:[^A-Za-z0-9_]|$)/.test(branch.rawCondition ?? '')) {
      add(finding(builder, 'hidden-gate', 'unreachable', 'intentionally-disabled', 'high',
        'A runtime branch contains a literal false gate and is unreachable.',
        recommendedTests['hidden-gate'] ?? 'Exercise the guarded branch.', ['runtime-read', 'execution-branch'], [branch]));
    }
    for (const read of runtimeReads) {
      if (read.boundName && read.ref.file === branch.ref.file && (branch.rawCondition ?? '').includes(read.boundName)) {
        builder.addEdge(read, branch, 'execution-branch', 'conditional', 'medium');
      }
    }
    for (const effect of effects) {
      if (effect.ref.file === branch.ref.file) builder.addEdge(branch, effect, 'observable-effect', 'conditional', 'medium');
    }
  }

  return findings;
}

function relatedWriteForState(state: InternalNode, builder: ExtractionBuilder): InternalNode | undefined {
  const handler = builder.handlers.find((candidate) => candidate.file === state.ref.file && state.setterName && candidate.body.includes(`${state.setterName}(`));
  const uiCall = handler
    ? builder.nodes.find((node) => node.role === 'ui-call' && node.ref.file === handler.file && node.pos >= handler.pos && node.end <= handler.end)
    : undefined;
  if (!uiCall) return undefined;
  const method = methodOf(uiCall);
  const preload = builder.nodes.find((node) => node.role === 'preload-method' && node.symbol === method);
  const handle = preload ? builder.nodes.find((node) => node.role === 'ipc-handle' && node.rawChannel === preload.rawChannel) : undefined;
  return handle ? builder.nodes.find((node) => node.role === 'config-write' && node.handleId === handle.id) : undefined;
}

function deriveTruthTables(builder: ExtractionBuilder, findings: Finding[], config: PatternsConfig): TruthTable[] {
  const states = builder.nodes.filter((node) => node.role === 'ui-state' && typeof node.defaultValue === 'boolean');
  const files = [...new Set(states.map((node) => node.ref.file))].sort();
  const tables: TruthTable[] = [];
  for (const file of files) {
    const fileStates = states.filter((node) => node.ref.file === file).sort((left, right) => left.pos - right.pos);
    const selected = fileStates.slice(0, config.maxTruthTableFlags);
    const flags = selected.map((node) => node.boundName ?? node.symbol);
    const defaults: Record<string, boolean | number | string> = {};
    for (const state of selected) defaults[state.boundName ?? state.symbol] = state.defaultValue ?? false;
    const envPresent = builder.nodes.some((node) => node.role === 'env-override');
    const inactiveDependencies = selected
      .filter((state) => {
        const write = relatedWriteForState(state, builder);
        if (!write?.rawKey) return true;
        return !builder.nodes.some((node) =>
          node.role === 'runtime-read' &&
          node.rawKey === write.rawKey &&
          node.boundName &&
          builder.nodes.some((branch) => branch.role === 'runtime-branch' && branch.ref.file === node.ref.file && (branch.rawCondition ?? '').includes(node.boundName ?? ''))
        );
      })
      .map((state) => state.boundName ?? state.symbol);
    const rows: TruthTableRow[] = [];
    const combinations = 2 ** selected.length;
    for (let mask = 0; mask < combinations; mask += 1) {
      const requested: Record<string, boolean> = {};
      const environmentOverridden: Record<string, boolean | 'unknown'> = {};
      const effective: Record<string, boolean | 'unknown'> = {};
      selected.forEach((state, index) => {
        const name = state.boundName ?? state.symbol;
        const value = (mask & (2 ** index)) !== 0;
        requested[name] = value;
        environmentOverridden[name] = envPresent ? 'unknown' : value;
        effective[name] = envPresent ? 'unknown' : value;
      });
      rows.push({
        requested,
        default: { ...defaults },
        saved: { ...requested },
        environmentOverridden,
        restarted: { ...requested },
        effective,
        explanation: `${envPresent ? 'Conflict possible: an environment override can differ from saved and restarted values; effective values require a positive runtime witness. ' : ''}${inactiveDependencies.length > 0 ? `Inactive dependencies: ${inactiveDependencies.join(', ')}. ` : ''}Saved and restarted values are inferred from requested values; no runtime effect is asserted.`
      });
    }
    tables.push({
      id: evidenceId('truth-table', file),
      file,
      flags,
      truncated: fileStates.length > selected.length,
      rows,
      inactiveDependencies,
      bypassOrFallback: inactiveDependencies.length > 0 || envPresent,
      staleDisplayedState: findings.some((item) => item.category === 'stale-ui-after-failed-save' && item.ref.file === file)
    });
  }
  return tables;
}

function statsFor(nodes: EvidenceNode[], edges: EvidenceEdge[], findings: Finding[]) {
  const count = (status: EvidenceStatus): number => findings.filter((finding) => finding.status === status).length;
  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    findingCount: findings.length,
    provenCount: count('proven'),
    inferredCount: count('inferred'),
    unknownCount: count('unknown'),
    conditionalCount: count('conditional'),
    unreachableCount: count('unreachable'),
    dynamicCount: count('dynamic'),
    contradictedCount: count('contradicted')
  };
}

export async function analyze(target: string, options: AnalyzeOptions = {}): Promise<AnalysisReport> {
  const config = options.config ?? await loadPatterns();
  const inventory = await inventoryWorkspace(target, {
    maxFiles: options.maxFiles ?? config.maxFiles,
    ignores: config.defaultIgnores,
    signal: options.signal
  });
  const sources = await readSourceFiles(inventory, options.signal);
  const tsConfig = await loadTsConfig(inventory.root);
  const program = createSemanticProgram(inventory, tsConfig);
  tsConfig.program = true;
  tsConfig.typeChecker = true;
  const builder = new ExtractionBuilder(inventory.root, program.getTypeChecker(), config.maxSemanticReferences, config.maxFunctionSummaries);
  addSourceFileNodes(builder, inventory);
  const knownFiles = new Set(inventory.files);
  const sourceFiles = new Map<string, ts.SourceFile>();
  for (const file of inventory.files) {
    const text = sources.get(file);
    if (text === undefined) continue;
    const absolute = path.join(inventory.root, file);
    sourceFiles.set(file, program.getSourceFile(absolute) ?? ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') || file.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    ));
  }
  for (const [file, sourceFile] of sourceFiles) registerFunctionSummaries(builder, file, sourceFile);
  for (const [file, sourceFile] of sourceFiles) {
    extractFile(builder, file, sourceFile, inventory.root, config, tsConfig, knownFiles);
  }
  if (builder.semanticCapReached || builder.functionCapReached) {
    inventory.truncated = true;
    inventory.issues.push({ kind: 'semantic-capped', path: inventory.root });
  }
  tsConfig.resolvedModules = builder.edges.filter((edge) => edge.kind === 'import' || edge.kind === 're-export').length;
  tsConfig.semanticReferences = builder.edges.filter((edge) => edge.kind === 'semantic-reference').length;
  finalizeReadRoles(builder);
  addDataFlowEdges(builder);
  const findings = deriveFindings(builder, inventory, config);
  const publicNodes = builder.nodes.map(publicNode);
  const publicEdges = builder.edges.map((edge) => ({ ...edge }));
  const truthTables = deriveTruthTables(builder, findings, config);
  const report: AnalysisReport = {
    schemaVersion: 'controltrace-report/1',
    tool: { name: 'ControlTrace', version: '1.0.0' },
    target: {
      root: inventory.root,
      filesInventoried: inventory.files.length,
      filesAnalyzed: sources.size,
      truncated: inventory.truncated,
      cancelled: inventory.cancelled,
      issues: inventory.issues
    },
    tsConfig: {
      found: tsConfig.found,
      baseUrl: tsConfig.baseUrl,
      paths: tsConfig.paths,
      resolvedModules: tsConfig.resolvedModules,
      semanticReferences: tsConfig.semanticReferences,
      program: tsConfig.program,
      typeChecker: tsConfig.typeChecker
    },
    nodes: publicNodes,
    edges: publicEdges,
    findings,
    truthTables,
    stats: statsFor(publicNodes, publicEdges, findings)
  };
  if (options.runtimeJsonl !== undefined) {
    report.runtimeCorrelation = correlateRuntime(options.runtimeJsonl, report, options.now ?? new Date());
  }
  return report;
}
