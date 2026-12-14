/* -------------------------------------------------------------------
   Soporta:  int (y long/short/char/unsigned tratados como 32 bits),
             + - * / %  & | ^ ~ << >>  ! && ||  < > <= >= == !=
             = += -= *= /= %= &= |= ^= <<= >>= ++ --
             if / else, while, do-while, for, break, continue, return
   No soporta: librerías (#include / printf / scanf...), funciones extra,
               arreglos ni punteros.
   RISC-V: genera SOLO las 33 instrucciones de la CPU del proyecto (sin jal,
           lui ni extensión M; x28/x29 reservados). * / % se hacen por software.
   -------------------------------------------------------------------- */
(function (root) {
  'use strict';

  const HALT_AT_END = true;
  const STACK_BASE = 0x1000;

  class CompileError extends Error {
    constructor(msg, line, errors) {
      super(msg);
      this.line = line || 0;
      this.name = 'CompileError';
      this.errors = Array.isArray(errors) ? errors : [{ line: this.line, message: msg }];
    }
  }
  const fail = (msg, line) => { throw new CompileError(msg, line); };

  function pushError(errors, msg, line) {
    const l = line || 0;
    if (!errors.some((e) => e.line === l && e.message === msg)) {
      errors.push({ line: l, message: msg });
    }
  }

  const LIB_FUNCS = [
    'printf', 'scanf', 'puts', 'gets', 'putchar', 'getchar', 'fflush',
    'malloc', 'calloc', 'realloc', 'free', 'exit',
    'strlen', 'strcpy', 'strcmp', 'strcat', 'memcpy', 'memset',
    'sqrt', 'pow', 'sin', 'cos', 'fopen', 'fclose', 'fprintf', 'fscanf', 'sprintf'
  ];

  /* ------------------------------------------------------
     DETECTOR RÁPIDO DE LIBRERÍAS (antes de compilar)
     ------------------------------------------------------ */
  function checkLibraries(src) {
    const errors = [];
    let i = 0, line = 1;
    const n = src.length;
    while (i < n) {
      const c = src[i];
      if (c === '\n') { line++; i++; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
        i += 2; continue;
      }
      if (c === '"' || c === "'") {
        const q = c; i++;
        while (i < n && src[i] !== q && src[i] !== '\n') { if (src[i] === '\\') i++; i++; }
        i++; continue;
      }
      if (c === '#') {
        let j = i;
        while (j < n && src[j] !== '\n') j++;
        const dir = src.slice(i, j).trim();
        if (/^#\s*include\b/.test(dir)) {
          pushError(errors, `Directiva ${dir} no permitida (requiere biblioteca externa).`, line);
        } else {
          pushError(errors, `Directiva de preprocesador ${dir} no permitida.`, line);
        }
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (/[A-Za-z0-9_]/.test(src[j] || '')) j++;
        const word = src.slice(i, j);
        let k = j;
        while (k < n && (src[k] === ' ' || src[k] === '\t')) k++;
        if (LIB_FUNCS.includes(word) && src[k] === '(') {
          pushError(errors, `Función de biblioteca '${word}()' no permitida.`, line);
        }
        i = j; continue;
      }
      i++;
    }
    return errors;
  }

  /* ------------------------------------------------------
     1. LEXER (texto -> lista de tokens, recolectando errores)
     ------------------------------------------------------ */
  const OPS3 = ['<<=', '>>='];
  const OPS2 = ['==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '++', '--',
                '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^='];
  const OPS1 = '+-*/%&|^~!<>=(){};,[]?:';

  function tokenize(src, errors = []) {
    const toks = [];
    let i = 0, line = 1;
    const n = src.length;
    while (i < n) {
      const c = src[i];
      if (c === '\n') { line++; i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      // comentarios
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
        if (i >= n) pushError(errors, 'Comentario de bloque sin cerrar (falta */)', line);
        i += 2; continue;
      }
      // directivas del preprocesador (#include, etc.)
      if (c === '#') {
        let j = i;
        while (j < n && src[j] !== '\n') j++;
        const directive = src.slice(i, j).trim();
        if (/^#\s*include\b/.test(directive)) {
          pushError(
            errors,
            `Biblioteca no soportada (${directive}): elimina cualquier #include y todo proceso que requiera bibliotecas externas.`,
            line
          );
        } else {
          pushError(
            errors,
            `Directiva de preprocesador no soportada (${directive}): elimina las directivas y procesos que requieran bibliotecas.`,
            line
          );
        }
        i = j; continue;
      }
      // numeros
      if (/[0-9]/.test(c)) {
        let j = i;
        if (c === '0' && /[xX]/.test(src[i + 1] || '')) {
          j += 2; while (/[0-9a-fA-F]/.test(src[j] || '')) j++;
          toks.push({ t: 'num', v: parseInt(src.slice(i, j), 16) | 0, line });
        } else {
          while (/[0-9]/.test(src[j] || '')) j++;
          toks.push({ t: 'num', v: Number(src.slice(i, j)) | 0, line });
        }
        while (/[uUlL]/.test(src[j] || '')) j++;
        i = j; continue;
      }
      // caracter 'a'
      if (c === "'") {
        let ch = src[i + 1], j = i + 2;
        if (ch === '\\') {
          const e = src[i + 2];
          ch = ({ n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', "'": "'" })[e];
          if (ch === undefined) {
            pushError(errors, `Secuencia de escape no válida '\\${e}'`, line);
            ch = '\0';
          }
          j = i + 3;
        }
        if (src[j] !== "'") {
          pushError(errors, 'Literal de carácter mal cerrado', line);
          i++; continue;
        }
        toks.push({ t: 'num', v: ch.charCodeAt(0), line });
        i = j + 1; continue;
      }
      // cadenas de texto "..."
      if (c === '"') {
        let j = i + 1;
        while (j < n && src[j] !== '"' && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
        if (src[j] !== '"') {
          pushError(errors, 'Cadena de texto sin cerrar (falta ")', line);
          i = j; continue;
        }
        toks.push({ t: 'str', v: src.slice(i, j + 1), line });
        i = j + 1; continue;
      }
      // identificadores
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (/[A-Za-z0-9_]/.test(src[j] || '')) j++;
        toks.push({ t: 'id', v: src.slice(i, j), line });
        i = j; continue;
      }
      // operadores
      const s3 = src.substr(i, 3), s2 = src.substr(i, 2);
      if (OPS3.includes(s3)) { toks.push({ t: 'op', v: s3, line }); i += 3; continue; }
      if (OPS2.includes(s2)) { toks.push({ t: 'op', v: s2, line }); i += 2; continue; }
      if (OPS1.includes(c)) { toks.push({ t: 'op', v: c, line }); i++; continue; }
      pushError(errors, `Carácter no reconocido '${c}'`, line);
      i++;
    }
    toks.push({ t: 'eof', v: 'fin del archivo', line });
    return toks;
  }

  /* ------------------------------------------------------
     2. PARSER (tokens -> AST, recuperándose tras cada error)
     ------------------------------------------------------ */
  const TYPE_WORDS = ['int', 'long', 'short', 'char', 'unsigned', 'signed'];
  const ASSIGN_OPS = ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='];
  const PREC = {
    '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5,
    '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7,
    '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10
  };

  const num = (v) => ({ k: 'num', v: v | 0 });
  const vr = (name, line) => ({ k: 'var', name, line });

  function stringify(n) {
    const w = (x) => (x.k === 'bin' ? `(${stringify(x)})` : stringify(x));
    switch (n.k) {
      case 'num': return String(n.v);
      case 'var': return n.name;
      case 'index': return `${n.name}[${stringify(n.idx)}]`;
      case 'un': return n.op + w(n.e);
      case 'bin': return `${w(n.l)} ${n.op} ${w(n.r)}`;
      case 'assign': return n.text || `${n.name} ${n.op} ${stringify(n.rhs)}`;
      case 'assign_idx': return n.text || `${n.name}[${stringify(n.idx)}] ${n.op} ${stringify(n.rhs)}`;
    }
    return '?';
  }

  function parse(tokens, errors = []) {
    let p = 0;
    const peek = (o = 0) => tokens[Math.min(p + o, tokens.length - 1)];
    const isOp = (v, o = 0) => peek(o).t === 'op' && peek(o).v === v;
    const isId = (v, o = 0) => peek(o).t === 'id' && peek(o).v === v;
    const isType = () => peek().t === 'id' && TYPE_WORDS.includes(peek().v);
    const isTypeAt = (o) => peek(o).t === 'id' && TYPE_WORDS.includes(peek(o).v);
    const expectOp = (v) => {
      if (!isOp(v)) fail(`Se esperaba '${v}' pero se encontró '${peek().v}'`, peek().line);
      return tokens[p++];
    };
    const expectId = () => {
      if (peek().t !== 'id') fail(`Se esperaba un identificador y se encontró '${peek().v}'`, peek().line);
      return tokens[p++];
    };
    const skipType = () => { while (isType()) p++; };

    // Sincronización para seguir analizando el resto de sentencias tras un error
    function syncStatement() {
      while (peek().t !== 'eof') {
        if (isOp(';')) { p++; return; }
        if (isOp('}')) return;
        p++;
      }
    }

    function parseAssign() {
      if (peek().t === 'id' && peek(1).t === 'op' && ASSIGN_OPS.includes(peek(1).v)) {
        const id = tokens[p++]; const op = tokens[p++].v;
        const rhs = parseAssign();
        const base = op.slice(0, -1);
        const e = op === '=' ? rhs : { k: 'bin', op: base, l: vr(id.v, id.line), r: rhs, line: id.line };
        return { k: 'assign', name: id.v, op, rhs, e, line: id.line };
      }
      const left = parseBin(1);
      if (left.k === 'index' && peek().t === 'op' && ASSIGN_OPS.includes(peek().v)) {
        const op = tokens[p++].v;
        const rhs = parseAssign();
        return { k: 'assign_idx', name: left.name, idx: left.idx, op, rhs, line: left.line };
      }
      return left;
    }
    function parseBin(minPrec) {
      let left = parseUnary();
      while (peek().t === 'op' && PREC[peek().v] >= minPrec) {
        const op = tokens[p++].v;
        const right = parseBin(PREC[op] + 1);
        left = { k: 'bin', op, l: left, r: right, line: left.line || right.line };
      }
      return left;
    }
    function incdec(id, op, prefix) {
      const e = { k: 'bin', op: op === '++' ? '+' : '-', l: vr(id.v, id.line), r: num(1), line: id.line };
      return { k: 'assign', name: id.v, op, rhs: num(1), e, line: id.line,
               text: prefix ? op + id.v : id.v + op };
    }
    function incdecIdx(name, idx, op, prefix, line) {
      const baseOp = op === '++' ? '+=' : '-=';
      return {
        k: 'assign_idx', name, idx, op: baseOp, rhs: num(1), line,
        text: prefix ? `${op}${name}[${stringify(idx)}]` : `${name}[${stringify(idx)}]${op}`
      };
    }
  
    function parseUnary() {
      const t = peek();
      if (t.t === 'op') {
        if (t.v === '-' || t.v === '+' || t.v === '!' || t.v === '~') {
          p++; const e = parseUnary();
          return t.v === '+' ? e : { k: 'un', op: t.v, e, line: t.line };
        }
        if (t.v === '++' || t.v === '--') {
          p++; const id = expectId();
          if (isOp('[')) {
            p++; const idx = parseAssign(); expectOp(']');
            return incdecIdx(id.v, idx, t.v, true, id.line);
          }
          return incdec(id, t.v, true);
        }
        if (t.v === '(') {
          if (isTypeAt(1)) {
            p++; skipType(); expectOp(')'); return parseUnary();
          }
          p++; const e = parseAssign(); expectOp(')'); return e;
        }
        if (t.v === '*' || t.v === '&') fail('Los punteros todavía no están soportados', t.line);
      }
      if (t.t === 'num') { p++; return num(t.v); }
      if (t.t === 'id') {
        if (isOp('(', 1)) {
          if (LIB_FUNCS.includes(t.v)) {
            fail(`La función de biblioteca '${t.v}()' no está soportada: elimina cualquier proceso que requiera bibliotecas.`, t.line);
          }
          fail(`Las llamadas a funciones ('${t.v}') todavía no están soportadas`, t.line);
        }
        p++;
        if (isOp('[')) {
          p++; const idx = parseAssign(); expectOp(']');
          if (isOp('++') || isOp('--')) {
            return incdecIdx(t.v, idx, tokens[p++].v, false, t.line);
          }
          return { k: 'index', name: t.v, idx, line: t.line };
        }
        if (isOp('++') || isOp('--')) return incdec(t, tokens[p++].v, false);
        return vr(t.v, t.line);
      }
      fail(`Expresión no válida cerca de '${t.v}'`, t.line);
    }

    function parseDeclaration() {
      skipType();
      const decls = [];
      do {
        if (isOp('*')) fail('Los punteros todavía no están soportados', peek().line);
        const id = expectId();
        if (isOp('[')) {
          p++;
          let sizeExpr = null;
          if (!isOp(']')) sizeExpr = parseAssign();
          expectOp(']');
          let initList = null;
          if (isOp('=')) {
            p++;
            expectOp('{');
            initList = [];
            if (!isOp('}')) {
              do {
                initList.push(parseAssign());
                if (isOp(',')) { p++; if (isOp('}')) break; } else break;
              } while (true);
            }
            expectOp('}');
          }
          let size = null;
          if (sizeExpr) {
            const f = fold(sizeExpr);
            if (f.k !== 'num' || f.v <= 0) {
              fail(`El tamaño del arreglo '${id.v}' debe ser una constante entera positiva`, id.line);
            }
            size = f.v;
          } else if (initList && initList.length > 0) {
            size = initList.length;
          } else {
            fail(`El arreglo '${id.v}' requiere un tamaño o una lista de inicialización`, id.line);
          }
          if (initList && initList.length > size) {
            fail(`Demasiados valores iniciales para '${id.v}[${size}]'`, id.line);
          }
          decls.push({ k: 'arr_decl', name: id.v, size, initList, line: id.line });
        } else {
          let init = null;
          if (isOp('=')) { p++; init = parseAssign(); }
          decls.push({ k: 'decl', name: id.v, init, line: id.line,
                       text: init ? `${id.v} = ${stringify(init)}` : `int ${id.v}` });
        }
        if (isOp(',')) p++; else break;
      } while (true);
      return { k: 'seq', body: decls };
    }

    function parseBlock() {
      const open = expectOp('{');
      const body = [];
      while (!isOp('}')) {
        if (peek().t === 'eof') {
          pushError(errors, "Falta cerrar una llave '}'", open.line);
          break;
        }
        const before = p;
        try {
          body.push(parseStatement());
        } catch (err) {
          pushError(errors, err.message || String(err), err.line || peek().line);
          syncStatement();
          if (p === before && peek().t !== 'eof') p++;
        }
      }
      if (isOp('}')) p++;
      return { k: 'block', body, line: open.line };
    }

    function parseStatement() {
      const t = peek();
      if (isOp('{')) return parseBlock();
      if (isOp(';')) { p++; return { k: 'seq', body: [] }; }
      if (isType()) { const d = parseDeclaration(); expectOp(';'); return d; }
      if (t.t === 'id' && LIB_FUNCS.includes(t.v) && isOp('(', 1)) {
        // Consumir toda la llamada para seguir revisando el resto del código
        p += 2; let depth = 1;
        while (depth > 0 && peek().t !== 'eof') {
          if (isOp('(')) depth++;
          else if (isOp(')')) depth--;
          p++;
        }
        if (isOp(';')) p++;
        pushError(
          errors,
          `La función de biblioteca '${t.v}()' no está soportada: elimina cualquier proceso que requiera bibliotecas.`,
          t.line
        );
        return { k: 'seq', body: [] };
      }
      if (t.t === 'id') {
        switch (t.v) {
          case 'if': {
            p++; expectOp('('); const cond = parseAssign(); expectOp(')');
            const then = parseStatement(); let els = null;
            if (isId('else')) { p++; els = parseStatement(); }
            return { k: 'if', cond, then, els, line: t.line };
          }
          case 'while': {
            p++; expectOp('('); const cond = parseAssign(); expectOp(')');
            return { k: 'while', cond, body: parseStatement(), line: t.line };
          }
          case 'do': {
            p++; const body = parseStatement();
            if (!isId('while')) fail("Se esperaba 'while' después del cuerpo de do", peek().line);
            p++; expectOp('('); const cond = parseAssign(); expectOp(')'); expectOp(';');
            return { k: 'dowhile', cond, body, line: t.line };
          }
          case 'for': {
            p++; expectOp('(');
            let init = null, cond = null, step = null;
            if (!isOp(';')) init = isType() ? parseDeclaration() : { k: 'expr', e: parseAssign(), line: t.line };
            expectOp(';');
            if (!isOp(';')) cond = parseAssign();
            expectOp(';');
            if (!isOp(')')) step = { k: 'expr', e: parseAssign(), line: t.line };
            expectOp(')');
            return { k: 'for', init, cond, step, body: parseStatement(), line: t.line };
          }
          case 'return': {
            p++; let e = null;
            if (!isOp(';')) e = parseAssign();
            expectOp(';');
            return { k: 'return', e, line: t.line };
          }
          case 'break': p++; expectOp(';'); return { k: 'break', line: t.line };
          case 'continue': p++; expectOp(';'); return { k: 'continue', line: t.line };
        }
      }
      const e = parseAssign(); expectOp(';');
      return { k: 'expr', e, line: t.line };
    }

    if (!(isType() || isId('void'))) {
      pushError(errors, "El programa debe empezar con 'int main() { ... }'", peek().line);
      return { name: 'main', body: { k: 'block', body: [] } };
    }
    p++; skipType();
    let fname = { v: 'main' };
    try {
      fname = expectId();
      expectOp('(');
      if (isId('void')) p++;
      if (!isOp(')')) pushError(errors, 'main no puede tener parámetros por ahora', peek().line);
      while (!isOp(')') && peek().t !== 'eof') p++;
      if (isOp(')')) p++;
    } catch (err) {
      pushError(errors, err.message || String(err), err.line || peek().line);
    }

    let body = { k: 'block', body: [] };
    if (isOp('{')) {
      body = parseBlock();
    } else {
      pushError(errors, "Se esperaba '{' para abrir el cuerpo de main", peek().line);
    }
    if (peek().t !== 'eof') {
      pushError(errors, 'Por ahora solo se admite una función (main)', peek().line);
    }
    return { name: fname.v, body };
  }

  /* ------------------------------------------------------
     3. OPTIMIZACION SIMPLE: plegado de constantes
     ------------------------------------------------------ */
  function evalBin(op, a, b, line) {
    switch (op) {
      case '+': return (a + b) | 0;
      case '-': return (a - b) | 0;
      case '*': return Math.imul(a, b);
      case '/': if (b === 0) fail('División entre cero en una constante', line); return Math.trunc(a / b) | 0;
      case '%': if (b === 0) fail('Módulo entre cero en una constante', line); return (a % b) | 0;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '<<': return a << (b & 31);
      case '>>': return a >> (b & 31);
      case '<': return +(a < b);
      case '>': return +(a > b);
      case '<=': return +(a <= b);
      case '>=': return +(a >= b);
      case '==': return +(a === b);
      case '!=': return +(a !== b);
      case '&&': return +(!!a && !!b);
      case '||': return +(!!a || !!b);
    }
    return 0;
  }
  const COMMUTATIVE = ['+', '*', '&', '|', '^'];
  const isPow2 = (v) => v > 1 && (v & (v - 1)) === 0;

  function fold(n) {
    switch (n.k) {
      case 'num': case 'var': return n;
      case 'index': return { ...n, idx: fold(n.idx) };
      case 'un': {
        const e = fold(n.e);
        if (e.k === 'num') {
          const v = e.v;
          return num(n.op === '-' ? -v : n.op === '~' ? ~v : v ? 0 : 1);
        }
        return { k: 'un', op: n.op, e, line: n.line };
      }
      case 'bin': {
        let l = fold(n.l), r = fold(n.r);
        if (l.k === 'num' && r.k === 'num') return num(evalBin(n.op, l.v, r.v, n.line));
        if (l.k === 'num' && COMMUTATIVE.includes(n.op)) { const t = l; l = r; r = t; }
        if (r.k === 'num') {
          if (r.v === 0 && ['+', '-', '|', '^', '<<', '>>'].includes(n.op)) return l;
          if (r.v === 1 && n.op === '*') return l;
          if (n.op === '*' && isPow2(r.v)) return { k: 'bin', op: '<<', l, r: num(Math.log2(r.v)), line: n.line };
        }
        return { k: 'bin', op: n.op, l, r, line: n.line };
      }
      case 'assign': return { ...n, e: fold(n.e) };
      case 'assign_idx': return { ...n, idx: fold(n.idx), rhs: fold(n.rhs) };
    }
    return n;
  }

  /* ------------------------------------------------------
     4. BACKENDS
     ------------------------------------------------------ */
  const fits = (v, bits) => v >= -(2 ** (bits - 1)) && v <= 2 ** (bits - 1) - 1;
  const hex = (v) => '0x' + (v >>> 0).toString(16).toUpperCase();
  const INVERT = { '==': '!=', '!=': '==', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };

  function setCmp(E, zero, op, d, a, b) {
    switch (op) {
      case '<':  E('slt', [d, a, b]); break;
      case '>':  E('slt', [d, b, a]); break;
      case '<=': E('slt', [d, b, a]); E('xori', [d, d, 1]); break;
      case '>=': E('slt', [d, a, b]); E('xori', [d, d, 1]); break;
      case '==': E('xor', [d, a, b]); E('sltiu', [d, d, 1]); break;
      case '!=': E('xor', [d, a, b]); E('sltu', [d, zero, d]); break;
    }
  }

  /* ----------------------------------------------------------------------
     RISC-V para la CPU del proyecto (subconjunto de 33 instrucciones):
       R: add sub and or xor sll srl sra slt sltu
       I: addi andi ori xori slli srli srai slti sltiu
       L: lb lh lw lbu lhu      S: sb sh sw
       B: beq bne blt bge bltu bgeu
     NO existen: jal, jalr, lui, auipc ni la extensión M (mul/div/rem).
     Registros: x0 = 0 · x28 y x29 RESERVADOS (DEADBEEF / CAFEBABE).
     Por eso:
       - los saltos incondicionales son  beq x0, x0, etiqueta
       - las constantes grandes se arman con addi + slli + ori (sin lui)
       - * / % se generan en línea con ciclos de sumas/restas y desplazamientos
         usando x1..x4 como registros de trabajo del compilador
     ---------------------------------------------------------------------- */
  function backendRiscv(E, ctx) {
    const RR = { '+': 'add', '-': 'sub', '&': 'and', '|': 'or', '^': 'xor', '<<': 'sll', '>>': 'sra' };
    const jump = (L) => E('beq', ['x0', 'x0', L]);
    const [T1, T2, T3, T4] = ['x1', 'x17', 'x3', 'x4'];

    // Secuencia para cargar una constante de 32 bits sin lui: trozos de 10/11/11 bits
    function liSteps(val) {
      const u = val >>> 0, c = [u >>> 22, (u >>> 11) & 2047, u & 2047];
      let i = c.findIndex((x) => x !== 0);
      const st = [['addi', c[i]]];
      let pend = 0;
      for (i++; i < 3; i++) {
        pend += 11;
        if (c[i] !== 0) { st.push(['slli', pend], ['ori', c[i]]); pend = 0; }
      }
      if (pend) st.push(['slli', pend]);
      return st;
    }
    function li(rd, v) {
      if (fits(v, 12)) return E('addi', [rd, 'x0', v]);
      const direct = liSteps(v), inv = liSteps(~v);
      const inverted = inv.length + 1 < direct.length;          // cargar ~v y luego xori -1
      (inverted ? inv : direct).forEach(([op, n], k) => {
        if (op === 'addi') E('addi', [rd, 'x0', n]);
        else E(op, [rd, rd, n]);
      });
      if (inverted) E('xori', [rd, rd, -1]);
    }

    // a * b  (32 bits bajos): suma y desplazamiento
    function mul(rd, a, b) {
      const id = ctx.newId(), Lp = `mul_${id}`, Ls = `mul_sk_${id}`, Le = `mul_fin_${id}`;
      E('addi', [T1, a, 0], 'multiplicando'); E('addi', [T2, b, 0], 'multiplicador'); E('addi', [T3, 'x0', 0], 'acumulador');
      ctx.label(Lp);
      E('beq', [T2, 'x0', Le]);
      E('andi', [T4, T2, 1]);
      E('beq', [T4, 'x0', Ls]);
      E('add', [T3, T3, T1]);
      ctx.label(Ls);
      E('slli', [T1, T1, 1]);
      E('srli', [T2, T2, 1]);
      jump(Lp);
      ctx.label(Le);
      E('addi', [rd, T3, 0], 'resultado');
    }

    // a / b  y  a % b  (con signo, truncando hacia 0 como C). b == 0 -> -1 y a, como RISC-V
    function divrem(isRem, rd, a, b) {
      const id = ctx.newId();
      const L = (n) => `${isRem ? 'rem' : 'div'}_${n}_${id}`;
      E('bne', [b, 'x0', L('nz')], isRem ? 'a % b' : 'a / b');
      if (isRem) E('addi', [rd, a, 0], 'divisor 0: resto = a'); else E('addi', [rd, 'x0', -1], 'divisor 0: -1');
      jump(L('fin'));
      ctx.label(L('nz'));
      E('addi', [T1, a, 0], '|a|'); E('bge', [a, 'x0', L('pa')]); E('sub', [T1, 'x0', a]); ctx.label(L('pa'));
      E('addi', [T2, b, 0], '|b|'); E('bge', [b, 'x0', L('pb')]); E('sub', [T2, 'x0', b]); ctx.label(L('pb'));
      E('addi', [T4, 'x0', 1], 'bit'); E('addi', [T3, 'x0', 0], 'cociente');
      ctx.label(L('al'));                                  // alinear divisor con el dividendo
      E('bgeu', [T2, T1, L('go')]);
      E('blt', [T2, 'x0', L('go')]);
      E('slli', [T2, T2, 1]); E('slli', [T4, T4, 1]);
      jump(L('al'));
      ctx.label(L('go'));
      ctx.label(L('lp'));                                  // resta y desplazamiento
      E('beq', [T4, 'x0', L('dn')]);
      E('bltu', [T1, T2, L('sk')]);
      E('sub', [T1, T1, T2]); E('or', [T3, T3, T4]);
      ctx.label(L('sk'));
      E('srli', [T2, T2, 1]); E('srli', [T4, T4, 1]);
      jump(L('lp'));
      ctx.label(L('dn'));
      if (isRem) {                                         // el resto toma el signo de a
        E('bge', [a, 'x0', L('ps')]);
        E('sub', [rd, 'x0', T1]); jump(L('fin'));
        ctx.label(L('ps')); E('addi', [rd, T1, 0]);
      } else {                                             // el cociente es negativo si los signos difieren
        E('xor', [T2, a, b]);
        E('bge', [T2, 'x0', L('ps')]);
        E('sub', [rd, 'x0', T3]); jump(L('fin'));
        ctx.label(L('ps')); E('addi', [rd, T3, 0]);
      }
      ctx.label(L('fin'));
    }

    return {
      name: 'RISC-V RV32I (subconjunto de la CPU)', cc: '#', zero: 'x0', ret: 'a0',
      vars: ['x5', 'x6', 'x7', 'x8', 'x9',
             'x18', 'x19', 'x20', 'x21', 'x22', 'x23', 'x24', 'x25', 'x26', 'x27', 'x30', 'x31'],
      temps: ['x11', 'x12', 'x13', 'x14', 'x15', 'x16'],
      abi: { x5: 't0', x6: 't1', x7: 't2', x8: 's0', x9: 's1',
             x18: 's2', x19: 's3', x20: 's4', x21: 's5', x22: 's6', x23: 's7', x24: 's8', x25: 's9',
             x26: 's10', x27: 's11', x30: 't5', x31: 't6', a0: 'x10' },
      li,
      mov: (rd, rs) => E('addi', [rd, rs, 0]),
      unary(op, rd, rs) {
        if (op === '-') E('sub', [rd, 'x0', rs]);
        else if (op === '~') E('xori', [rd, rs, -1]);
        else E('sltiu', [rd, rs, 1]);
      },
      binop(op, rd, a, b) {
        if (op === '*') return mul(rd, a, b);
        if (op === '/') return divrem(false, rd, a, b);
        if (op === '%') return divrem(true, rd, a, b);
        E(RR[op], [rd, a, b]);
      },
      binopImm(op, rd, a, v) {
        if (op === '+' && fits(v, 12)) return E('addi', [rd, a, v]), true;
        if (op === '-' && fits(-v, 12)) return E('addi', [rd, a, -v]), true;
        if (op === '&' && fits(v, 12)) return E('andi', [rd, a, v]), true;
        if (op === '|' && fits(v, 12)) return E('ori', [rd, a, v]), true;
        if (op === '^' && fits(v, 12)) return E('xori', [rd, a, v]), true;
        if (op === '<<' && v >= 0 && v <= 31) return E('slli', [rd, a, v]), true;
        if (op === '>>' && v >= 0 && v <= 31) return E('srai', [rd, a, v]), true;
        return false;
      },
      cmpValue: (op, d, a, b) => setCmp(E, 'x0', op, d, a, b),
      branchCmp(op, a, b, L) {
        switch (op) {
          case '==': E('beq', [a, b, L]); break;
          case '!=': E('bne', [a, b, L]); break;
          case '<':  E('blt', [a, b, L]); break;
          case '>=': E('bge', [a, b, L]); break;
          case '>':  E('blt', [b, a, L]); break;
          case '<=': E('bge', [b, a, L]); break;
        }
      },
      branchNZ: (r, L, ifTrue) => E(ifTrue ? 'bne' : 'beq', [r, 'x0', L]),
      sp: 'sp',
      fitsMemOff: (off) => fits(off, 12),
      load: (rd, base, off) => E('lw', [rd, `${off}(${base})`]),
      store: (rs, base, off) => E('sw', [rs, `${off}(${base})`]),
      shl2AddSp(rd, idxReg) { E('slli', [rd, idxReg, 2]); E('add', [rd, rd, 'sp']); },
      jump
    };
  }

  function backendMips(E) {
    return {
      name: 'MIPS32', cc: '#', zero: '$zero', ret: '$v0',
      vars: ['$t0', '$t1', '$t2', '$t3', '$t4', '$t5', '$t6', '$t7', '$t8', '$t9',
             '$s0', '$s1', '$s2', '$s3', '$s4', '$s5', '$s6', '$s7'],
      temps: ['$a0', '$a1', '$a2', '$a3', '$v1'],
      abi: {},
      li(rd, v) {
        if (fits(v, 16)) return E('addi', [rd, '$zero', v]);
        E('lui', [rd, hex((v >>> 16) & 0xFFFF)]);
        if ((v & 0xFFFF) !== 0) E('ori', [rd, rd, hex(v & 0xFFFF)]);
      },
      mov: (rd, rs) => E('add', [rd, rs, '$zero']),
      unary(op, rd, rs) {
        if (op === '-') E('sub', [rd, '$zero', rs]);
        else if (op === '~') E('nor', [rd, rs, '$zero']);
        else E('sltiu', [rd, rs, 1]);
      },
      binop(op, rd, a, b) {
        const m = { '+': 'add', '-': 'sub', '*': 'mul', '&': 'and', '|': 'or', '^': 'xor',
                    '<<': 'sllv', '>>': 'srav' };
        if (op === '/') { E('div', [a, b]); E('mflo', [rd]); }
        else if (op === '%') { E('div', [a, b]); E('mfhi', [rd]); }
        else E(m[op], [rd, a, b]);
      },
      binopImm(op, rd, a, v) {
        if (op === '+' && fits(v, 16)) return E('addi', [rd, a, v]), true;
        if (op === '-' && fits(-v, 16)) return E('addi', [rd, a, -v]), true;
        if (op === '&' && v >= 0 && v <= 0xFFFF) return E('andi', [rd, a, v]), true;
        if (op === '|' && v >= 0 && v <= 0xFFFF) return E('ori', [rd, a, v]), true;
        if (op === '^' && v >= 0 && v <= 0xFFFF) return E('xori', [rd, a, v]), true;
        if (op === '<<' && v >= 0 && v <= 31) return E('sll', [rd, a, v]), true;
        if (op === '>>' && v >= 0 && v <= 31) return E('sra', [rd, a, v]), true;
        return false;
      },
      cmpValue: (op, d, a, b) => setCmp(E, '$zero', op, d, a, b),
      branchCmp(op, a, b, L) {
        if (op === '==') return E('beq', [a, b, L]);
        if (op === '!=') return E('bne', [a, b, L]);
        if (op === '<')  { E('slt', ['$at', a, b]); return E('bne', ['$at', '$zero', L]); }
        if (op === '>=') { E('slt', ['$at', a, b]); return E('beq', ['$at', '$zero', L]); }
        if (op === '>')  { E('slt', ['$at', b, a]); return E('bne', ['$at', '$zero', L]); }
        if (op === '<=') { E('slt', ['$at', b, a]); return E('beq', ['$at', '$zero', L]); }
      },
      branchNZ: (r, L, ifTrue) => E(ifTrue ? 'bne' : 'beq', [r, '$zero', L]),
      sp: '$sp',
      fitsMemOff: (off) => fits(off, 16),
      load: (rd, base, off) => E('lw', [rd, `${off}(${base})`]),
      store: (rs, base, off) => E('sw', [rs, `${off}(${base})`]),
      shl2AddSp(rd, idxReg) { E('sll', [rd, idxReg, 2]); E('add', [rd, rd, '$sp']); },
      jump: (L) => E('j', [L])
    };
  }

  function backendArm(E) {
    const enc = (v) => {
      const u = v >>> 0;
      for (let r = 0; r < 32; r += 2) {
        const x = r === 0 ? u : ((u << r) | (u >>> (32 - r))) >>> 0;
        if (x <= 255) return true;
      }
      return false;
    };
    const CC = { '==': 'eq', '!=': 'ne', '<': 'lt', '>=': 'ge', '>': 'gt', '<=': 'le' };
    return {
      name: 'ARMv7 A32', cc: '@', zero: null, ret: 'r0',
      vars: ['r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11'],
      temps: ['r1', 'r2', 'r3', 'r12'],
      abi: {},
      li(rd, v) {
        if (enc(v)) return E('mov', [rd, '#' + v]);
        if (enc(~v)) return E('mvn', [rd, '#' + (~v)]);
        E('ldr', [rd, '=' + hex(v)]);
      },
      mov: (rd, rs) => E('mov', [rd, rs]),
      unary(op, rd, rs) {
        if (op === '-') E('rsb', [rd, rs, '#0']);
        else if (op === '~') E('mvn', [rd, rs]);
        else { E('cmp', [rs, '#0']); E('moveq', [rd, '#1']); E('movne', [rd, '#0']); }
      },
      binop(op, rd, a, b, line) {
        if (op === '/' || op === '%')
          fail('ARM A32 básico no tiene instrucción de división por hardware (usa RISC-V o MIPS para / y %)', line);
        const m = { '+': 'add', '-': 'sub', '*': 'mul', '&': 'and', '|': 'orr', '^': 'eor',
                    '<<': 'lsl', '>>': 'asr' };
        E(m[op], [rd, a, b]);
      },
      binopImm(op, rd, a, v) {
        if (op === '+' && enc(v)) return E('add', [rd, a, '#' + v]), true;
        if (op === '-' && enc(v)) return E('sub', [rd, a, '#' + v]), true;
        if (op === '&' && enc(v)) return E('and', [rd, a, '#' + v]), true;
        if (op === '|' && enc(v)) return E('orr', [rd, a, '#' + v]), true;
        if (op === '^' && enc(v)) return E('eor', [rd, a, '#' + v]), true;
        if (op === '<<' && v >= 1 && v <= 31) return E('lsl', [rd, a, '#' + v]), true;
        if (op === '>>' && v >= 1 && v <= 31) return E('asr', [rd, a, '#' + v]), true;
        return false;
      },
      cmpValue(op, d, a, b) {
        E('cmp', [a, b]); E('mov', [d, '#0']); E('mov' + CC[op], [d, '#1']);
      },
      branchCmp(op, a, b, L) { E('cmp', [a, b]); E('b' + CC[op], [L]); },
      branchNZ(r, L, ifTrue) { E('cmp', [r, '#0']); E(ifTrue ? 'bne' : 'beq', [L]); },
      sp: 'sp',
      fitsMemOff: (off) => off >= 0 && off <= 4095,
      load: (rd, base, off) => E('ldr', [rd, off === 0 ? `[${base}]` : `[${base}, #${off}]`]),
      store: (rs, base, off) => E('str', [rs, off === 0 ? `[${base}]` : `[${base}, #${off}]`]),
      shl2AddSp(rd, idxReg) { E('lsl', [rd, idxReg, '#2']); E('add', [rd, rd, 'sp']); },
      jump: (L) => E('b', [L])
    };
  }

  const BACKENDS = { riscv: backendRiscv, mips: backendMips, arm: backendArm };

  /* ------------------------------------------------------
     5. GENERADOR DE CODIGO (recolectando errores semánticos)
     ------------------------------------------------------ */
  const REL = ['<', '>', '<=', '>=', '==', '!='];

  class CodeGen {
    constructor(isa, opts, errors) {
      this.isa = isa;
      this.halt = !opts || opts.halt !== false ? HALT_AT_END : false;
      this.errors = errors || [];
      this.lines = [];
      this.note = null;
      this.sid = 0;
      this.scopes = [];
      this.arrScopes = [];
      this.stackOffset = 0;
      this.usedVars = new Set();
      this.tempStack = [];
      this.loops = [];
      this.decls = [];
      this.finUsed = false;
      this.be = BACKENDS[isa]((op, args, c) => this.emit(op, args, c),
                              { label: (n) => this.label(n), newId: () => this.newId() });
    }
    emit(op, args, comment) {
      const c = comment !== undefined ? comment : this.note;
      this.note = null;
      this.lines.push({ t: 'ins', op, args, comment: c || '' });
    }
    label(name) { this.lines.push({ t: 'label', name }); }
    newId() { return ++this.sid; }

    allocVar(name, line) {
      const scope = this.scopes[this.scopes.length - 1];
      const ascope = this.arrScopes[this.arrScopes.length - 1];
      if (scope.has(name) || ascope.has(name)) fail(`'${name}' ya fue declarado en este bloque`, line);
      const reg = this.be.vars.find((r) => !this.usedVars.has(r));
      if (!reg) fail(`Demasiadas variables: se acabaron los registros de ${this.be.name}`, line);
      this.usedVars.add(reg);
      scope.set(name, reg);
      this.decls.push({ name, reg });
      return reg;
    }

    allocArray(name, size, line) {
      const scope = this.scopes[this.scopes.length - 1];
      const ascope = this.arrScopes[this.arrScopes.length - 1];
      if (scope.has(name) || ascope.has(name)) fail(`'${name}' ya fue declarado en este bloque`, line);
      const offset = this.stackOffset;
      this.stackOffset += size * 4;
      const info = { name, size, offset };
      ascope.set(name, info);
      this.decls.push({ name: `${name}[${size}]`, reg: `${this.be.sp}+${offset}` });
      return info;
    }

    lookup(name, line) {
      for (let i = this.scopes.length - 1; i >= 0; i--) {
        if (this.scopes[i].has(name)) return this.scopes[i].get(name);
        if (this.arrScopes[i].has(name)) fail(`'${name}' es un arreglo: debes indicar un índice como ${name}[i]`, line);
      }
      fail(`La variable '${name}' no ha sido declarada`, line);
    }

    lookupArray(name, line) {
      for (let i = this.arrScopes.length - 1; i >= 0; i--) {
        if (this.arrScopes[i].has(name)) return this.arrScopes[i].get(name);
        if (this.scopes[i].has(name)) fail(`'${name}' no es un arreglo`, line);
      }
      fail(`El arreglo '${name}' no ha sido declarado`, line);
    }

    pushScope() { this.scopes.push(new Map()); this.arrScopes.push(new Map()); }
    popScope() {
      for (const r of this.scopes.pop().values()) this.usedVars.delete(r);
      this.arrScopes.pop();
    }

    resolveArrSlot(arr, idxNode, line) {
      const be = this.be;
      const idx = fold(idxNode);
      if (idx.k === 'num') {
        if (idx.v < 0 || idx.v >= arr.size) {
          fail(`Índice fuera de rango en '${arr.name}[${idx.v}]' (tamaño ${arr.size})`, line);
        }
        const byteOff = arr.offset + idx.v * 4;
        if (be.fitsMemOff(byteOff)) return { base: be.sp, off: byteOff };
        const t = this.allocTemp(line);
        be.li(t, byteOff);
        be.binop('+', t, t, be.sp, line);
        return { base: t, off: 0 };
      }
      let idxReg;
      let addrReg;
      if (idx.k === 'var') {
        idxReg = this.lookup(idx.name, idx.line);
        addrReg = this.allocTemp(line);
      } else {
        addrReg = this.allocTemp(line);
        this.genExpr(idx, addrReg);
        idxReg = addrReg;
      }
      be.shl2AddSp(addrReg, idxReg);
      if (be.fitsMemOff(arr.offset)) return { base: addrReg, off: arr.offset };
      const tOff = this.allocTemp(line);
      be.li(tOff, arr.offset);
      be.binop('+', addrReg, addrReg, tOff, line);
      return { base: addrReg, off: 0 };
    }

    allocTemp(line) {
      const reg = this.be.temps.find((r) => !this.tempStack.includes(r));
      if (!reg) fail('Expresión demasiado compleja: se acabaron los registros temporales', line);
      this.tempStack.push(reg);
      return reg;
    }
    mark() { return this.tempStack.length; }
    release(m) { this.tempStack.length = m; }

    operand(n) {
      if (n.k === 'var') return this.lookup(n.name, n.line);
      if (n.k === 'num' && n.v === 0 && this.be.zero) return this.be.zero;
      const t = this.allocTemp(n.line);
      this.genExpr(n, t);
      return t;
    }

    genExpr(n, dest) {
      const be = this.be;
      switch (n.k) {
        case 'num': return be.li(dest, n.v);
        case 'var': {
          const r = this.lookup(n.name, n.line);
          if (r !== dest) be.mov(dest, r);
          return;
        }
        case 'assign': {
          const r = this.lookup(n.name, n.line);
          this.genExpr(n.e, r);
          if (dest && dest !== r) be.mov(dest, r);
          return;
        }
        case 'un': {
          const m = this.mark();
          const r = this.operand(n.e);
          be.unary(n.op, dest, r);
          return this.release(m);
        }
        case 'bin': {
          if (n.op === '&&' || n.op === '||') {
            const id = this.newId(), Lf = `false_${id}`, Le = `fin_val_${id}`;
            this.genBranch(n, Lf, false);
            be.li(dest, 1); be.jump(Le);
            this.label(Lf); be.li(dest, 0);
            this.label(Le);
            return;
          }
          const m = this.mark();
          const a = this.operand(n.l);
          if (REL.includes(n.op)) {
            const b = this.operand(n.r);
            be.cmpValue(n.op, dest, a, b);
          } else if (n.r.k === 'num' && be.binopImm(n.op, dest, a, n.r.v)) {
            /* emitido con inmediato */
          } else {
            const b = this.operand(n.r);
            be.binop(n.op, dest, a, b, n.line);
          }
          return this.release(m);
        }
        case 'index': {
          const arr = this.lookupArray(n.name, n.line);
          const m = this.mark();
          const slot = this.resolveArrSlot(arr, n.idx, n.line);
          be.load(dest, slot.base, slot.off);
          return this.release(m);
        }
        case 'assign_idx': {
          const arr = this.lookupArray(n.name, n.line);
          const m = this.mark();
          if (n.op === '=') {
            const valReg = this.operand(n.rhs);
            const slot = this.resolveArrSlot(arr, n.idx, n.line);
            be.store(valReg, slot.base, slot.off);
            if (dest && dest !== valReg) be.mov(dest, valReg);
          } else {
            const baseOp = n.op.slice(0, -1);
            const slot = this.resolveArrSlot(arr, n.idx, n.line);
            const cur = this.allocTemp(n.line);
            be.load(cur, slot.base, slot.off);
            if (n.rhs.k === 'num' && be.binopImm(baseOp, cur, cur, n.rhs.v)) {
              /* emitido con inmediato */
            } else {
              const rhsReg = this.operand(n.rhs);
              be.binop(baseOp, cur, cur, rhsReg, n.line);
            }
            be.store(cur, slot.base, slot.off);
            if (dest && dest !== cur) be.mov(dest, cur);
          }
          return this.release(m);
        }
      }
    }

    genBranch(n, target, jumpIfTrue) {
      n = fold(n);
      const be = this.be;
      if (n.k === 'num') { if ((n.v !== 0) === jumpIfTrue) be.jump(target); return; }
      if (n.k === 'un' && n.op === '!') return this.genBranch(n.e, target, !jumpIfTrue);
      if (n.k === 'bin' && (n.op === '&&' || n.op === '||')) {
        const isAnd = n.op === '&&';
        if (isAnd !== jumpIfTrue) {
          this.genBranch(n.l, target, jumpIfTrue);
          this.genBranch(n.r, target, jumpIfTrue);
        } else {
          const skip = `sc_${this.newId()}`;
          this.genBranch(n.l, skip, !jumpIfTrue);
          this.genBranch(n.r, target, jumpIfTrue);
          this.label(skip);
        }
        return;
      }
      const m = this.mark();
      if (n.k === 'bin' && REL.includes(n.op)) {
        const a = this.operand(n.l), b = this.operand(n.r);
        be.branchCmp(jumpIfTrue ? n.op : INVERT[n.op], a, b, target);
      } else {
        const r = this.operand(n);
        be.branchNZ(r, target, jumpIfTrue);
      }
      this.release(m);
    }

    genStmtSafe(s, tail) {
      const m = this.mark();
      try {
        this.genStmt(s, tail);
      } catch (err) {
        this.release(m);
        pushError(this.errors, err.message || String(err), err.line || s.line);
      }
    }

    genStmt(s, tail) {
      const be = this.be;
      switch (s.k) {
        case 'seq': s.body.forEach((x) => this.genStmtSafe(x)); break;
        case 'block':
          this.pushScope(); s.body.forEach((x) => this.genStmtSafe(x)); this.popScope(); break;
        case 'decl': {
          const reg = this.allocVar(s.name, s.line);
          if (s.init) { this.note = s.text; this.genExpr(fold(s.init), reg); }
          else this.lines.push({ t: 'comment', text: `${s.text} → ${reg}` });
          break;
        }
        case 'expr': {
          this.note = stringify(s.e);
          const e = fold(s.e);
          if (e.k === 'assign' || e.k === 'assign_idx') this.genExpr(e, null);
          break;
        }
        case 'if': {
          const id = this.newId(), c = fold(s.cond);
          if (c.k === 'num') {
            const br = c.v ? s.then : s.els;
            if (br) this.genStmtSafe(br);
            break;
          }
          const Lelse = `else_${id}`, Lend = `endif_${id}`;
          this.note = `if (${stringify(s.cond)})`;
          this.genBranch(c, Lelse, false);
          this.genStmtSafe(s.then);
          if (s.els) {
            be.jump(Lend);
            this.label(Lelse);
            this.genStmtSafe(s.els);
            this.label(Lend);
          } else this.label(Lelse);
          break;
        }
        case 'while': {
          const id = this.newId(), Lw = `while_${id}`, Le = `endwhile_${id}`;
          this.label(Lw);
          this.note = `while (${stringify(s.cond)})`;
          this.genBranch(s.cond, Le, false);
          this.loops.push({ brk: Le, cont: Lw });
          this.genStmtSafe(s.body);
          this.loops.pop();
          be.jump(Lw);
          this.label(Le);
          break;
        }
        case 'dowhile': {
          const id = this.newId(), Ld = `do_${id}`, Lc = `cond_${id}`, Le = `enddo_${id}`;
          this.label(Ld);
          this.loops.push({ brk: Le, cont: Lc });
          this.genStmtSafe(s.body);
          this.loops.pop();
          this.label(Lc);
          this.note = `while (${stringify(s.cond)})`;
          this.genBranch(s.cond, Ld, true);
          this.label(Le);
          break;
        }
        case 'for': {
          const id = this.newId(), Lf = `for_${id}`, Lc = `step_${id}`, Le = `endfor_${id}`;
          this.pushScope();
          if (s.init) this.genStmtSafe(s.init);
          this.label(Lf);
          if (s.cond) { this.note = `for: ${stringify(s.cond)}`; this.genBranch(s.cond, Le, false); }
          this.loops.push({ brk: Le, cont: Lc });
          this.genStmtSafe(s.body);
          this.loops.pop();
          this.label(Lc);
          if (s.step) this.genStmtSafe(s.step);
          be.jump(Lf);
          this.label(Le);
          this.popScope();
          break;
        }
        case 'return': {
          if (s.e) { this.note = `return ${stringify(s.e)}`; this.genExpr(fold(s.e), be.ret); }
          if (!tail) { this.finUsed = true; this.note = 'salta al final'; be.jump('fin'); }
          break;
        }
        case 'break':
        case 'continue': {
          const lp = this.loops[this.loops.length - 1];
          if (!lp) fail(`'${s.k}' fuera de un ciclo`, s.line);
          this.note = s.k;
          be.jump(s.k === 'break' ? lp.brk : lp.cont);
          break;
        }
        case 'arr_decl': {
          const arr = this.allocArray(s.name, s.size, s.line);
          this.lines.push({ t: 'comment', text: `int ${s.name}[${s.size}] → ${be.sp}+${arr.offset}` });
          if (s.initList) {
            for (let i = 0; i < s.size; i++) {
              const expr = i < s.initList.length ? fold(s.initList[i]) : num(0);
              const m = this.mark();
              this.note = `${s.name}[${i}] = ${stringify(expr)}`;
              const valReg = this.operand(expr);
              const slot = this.resolveArrSlot(arr, num(i), s.line);
              be.store(valReg, slot.base, slot.off);
              this.release(m);
            }
          }
          break;
        }
      }
      this.note = null;
    }

    genProgram(prog) {
      this.pushScope();
      const body = prog.body.body;
      body.forEach((s, i) => this.genStmtSafe(s, i === body.length - 1));
      this.popScope();

      if (this.stackOffset > 0) {
        const bodyLines = this.lines;
        this.lines = [];
        this.note = `base de pila en RAM (${hex(STACK_BASE)}) para arreglos`;
        this.be.li(this.be.sp, STACK_BASE);
        this.lines = this.lines.concat(bodyLines);
      }

      if (this.finUsed || this.halt) this.label('fin');
      if (this.halt) { this.note = 'fin del programa: la CPU se queda aquí'; this.be.jump('fin'); }
    }
  }

  /* ------------------------------------------------------
     6. SALIDA
     ------------------------------------------------------ */
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const REG_RE = {
    riscv: /^(x\d+|a\d|t\d|s\d+|zero|sp|ra)$/,
    mips: /^\$\w+$/,
    arm: /^(r\d+|sp|lr|pc)$/
  };

  function render(lines, isa, cc) {
    const COL = 30;
    const text = [], html = [];
    for (const ln of lines) {
      if (ln.t === 'label') { text.push(`${ln.name}:`); html.push(`<span class="l">${esc(ln.name)}:</span>`); continue; }
      if (ln.t === 'comment') { text.push(`${cc} ${ln.text}`); html.push(`<span class="c">${esc(cc + ' ' + ln.text)}</span>`); continue; }
      if (ln.t === 'blank') { text.push(''); html.push(''); continue; }
      const args = ln.args.map(String);
      let plain = '    ' + ln.op.padEnd(5) + ' ' + args.join(', ');
      let h = '    <span class="k">' + esc(ln.op.padEnd(5)) + '</span> ' + args.map((a) => {
        if (REG_RE[isa].test(a)) return `<span class="r">${esc(a)}</span>`;
        if (/^[#=]?-?(0x[0-9A-Fa-f]+|\d+)$/.test(a)) return `<span class="n">${esc(a)}</span>`;
        const memParen = a.match(/^(-?\d+)\(([^)]+)\)$/);
        if (memParen) return `<span class="n">${esc(memParen[1])}</span>(<span class="r">${esc(memParen[2])}</span>)`;
        const memBrack = a.match(/^\[([^,\]]+)(?:,\s*(#-?\d+))?\]$/);
        if (memBrack) {
          return memBrack[2]
            ? `[<span class="r">${esc(memBrack[1])}</span>, <span class="n">${esc(memBrack[2])}</span>]`
            : `[<span class="r">${esc(memBrack[1])}</span>]`;
        }
        return `<span class="l">${esc(a)}</span>`;
      }).join(', ');
      if (ln.comment) {
        const pad = ' '.repeat(Math.max(2, COL - plain.length));
        plain += pad + cc + ' ' + ln.comment;
        h += pad + `<span class="c">${esc(cc + ' ' + ln.comment)}</span>`;
      }
      text.push(plain); html.push(h);
    }
    return { text: text.join('\n'), html: html.join('\n') };
  }

  function compile(source, isa, opts) {
    if (!BACKENDS[isa]) fail(`ISA desconocida: ${isa}`);
    const errors = [];
    const tokens = tokenize(source, errors);
    const prog = parse(tokens, errors);
    const cg = new CodeGen(isa, opts, errors);
    cg.genProgram(prog);

    if (errors.length > 0) {
      errors.sort((a, b) => a.line - b.line);
      const summary = errors.length === 1
        ? errors[0].message
        : `Se encontraron ${errors.length} errores en el código C.`;
      throw new CompileError(summary, errors[0].line, errors);
    }

    const cc = cg.be.cc;
    const header = [{ t: 'comment', text: `C2HDL · ${cg.be.name}` }];
    if (cg.decls.length) {
      header.push({ t: 'comment', text: 'variable → registro' });
      cg.decls.forEach((d) => {
        const abi = cg.be.abi[d.reg];
        header.push({ t: 'comment', text: `  ${d.name} → ${d.reg}${abi ? ' (' + abi + ')' : ''}` });
      });
    }
    header.push({ t: 'comment', text: `valor de retorno → ${cg.be.ret}` });
    const all = header.concat(cg.lines);
    const out = render(all, isa, cc);
    return {
      isa, text: out.text, html: out.html, lines: all,
      vars: cg.decls, instructions: cg.lines.filter((l) => l.t === 'ins').length
    };
  }

  const API = { compile, tokenize, parse, checkLibraries, CompileError, ISAS: Object.keys(BACKENDS) };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.C2ASM = API;
})(typeof window !== 'undefined' ? window : globalThis);