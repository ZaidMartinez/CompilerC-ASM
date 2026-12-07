(() => {
  const toBin32 = (num) => ((num >>> 0).toString(2)).padStart(32, "0");
  const toHex32 = (num) => ((num >>> 0).toString(16)).toUpperCase().padStart(8, "0");

  // Convierte inmediato con signo a complemento a dos de `bits` bits
  const signedBits = (val, bits) => {
    const min = -(1 << (bits - 1));
    const max = (1 << (bits - 1)) - 1;
    if (val < min || val > max) {
      throw new Error(`Inmediato fuera de rango (${bits} bits con signo): ${val}`);
    }
    const mask = (1 << bits) - 1;
    return val & mask;
  };

  // Convierte inmediato sin signo de `bits` bits
  const unsignedBits = (val, bits) => {
    const max = (1 << bits) - 1;
    if (val < 0 || val > max) {
      throw new Error(`Inmediato fuera de rango (${bits} bits sin signo): ${val}`);
    }
    return val >>> 0;
  };

  function parseNumber(token) {
    const clean = token.replace(/^#/, "").trim();
    if (/^-?0x[0-9a-fA-F]+$/.test(clean)) return parseInt(clean, 16);
    if (/^-?\d+$/.test(clean)) return parseInt(clean, 10);
    throw new Error(`Número o inmediato inválido: "${token}"`);
  }

  // ---------- Tablas de registros ----------
  const RV_ABI = {
    zero: 0, ra: 1, sp: 2, gp: 3, tp: 4,
    t0: 5, t1: 6, t2: 7,
    s0: 8, fp: 8, s1: 9,
    a0: 10, a1: 11, a2: 12, a3: 13, a4: 14, a5: 15, a6: 16, a7: 17,
    s2: 18, s3: 19, s4: 20, s5: 21, s6: 22, s7: 23, s8: 24, s9: 25, s10: 26, s11: 27,
    t3: 28, t4: 29, t5: 30, t6: 31
  };

  function rvReg(name) {
    const r = name.trim().toLowerCase();
    if (/^x(\d+)$/.test(r)) {
      const idx = Number(RegExp.$1);
      if (idx >= 0 && idx <= 31) return idx;
    }
    if (r in RV_ABI) return RV_ABI[r];
    throw new Error(`Registro RISC-V inválido: "${name}"`);
  }

  const MIPS_REGS = {
    $zero: 0, $at: 1,
    $v0: 2, $v1: 3,
    $a0: 4, $a1: 5, $a2: 6, $a3: 7,
    $t0: 8, $t1: 9, $t2: 10, $t3: 11, $t4: 12, $t5: 13, $t6: 14, $t7: 15,
    $s0: 16, $s1: 17, $s2: 18, $s3: 19, $s4: 20, $s5: 21, $s6: 22, $s7: 23,
    $t8: 24, $t9: 25,
    $k0: 26, $k1: 27,
    $gp: 28, $sp: 29, $fp: 30, $ra: 31
  };

  function mipsReg(name) {
    const r = name.trim();
    if (r in MIPS_REGS) return MIPS_REGS[r];
    if (/^\$(\d+)$/.test(r)) {
      const idx = Number(RegExp.$1);
      if (idx >= 0 && idx <= 31) return idx;
    }
    throw new Error(`Registro MIPS inválido: "${name}"`);
  }

  function armReg(name) {
    const r = name.trim().toLowerCase();
    const aliases = { sp: 13, lr: 14, pc: 15 };
    if (r in aliases) return aliases[r];
    if (/^r(\d+)$/.test(r)) {
      const idx = Number(RegExp.$1);
      if (idx >= 0 && idx <= 15) return idx;
    }
    throw new Error(`Registro ARM inválido: "${name}"`);
  }

  // ---------- Codificadores por ISA ----------
  function encodeRiscv(op, args, pc, symTable) {
    // Tipo R: funct7[31:25] | rs2[24:20] | rs1[19:15] | funct3[14:12] | rd[11:7] | opcode[6:0]
    if (op === "add" || op === "sub") {
      const rd = rvReg(args[0]);
      const rs1 = rvReg(args[1]);
      const rs2 = rvReg(args[2]);
      const funct7 = op === "sub" ? 0b0100000 : 0b0000000;
      const word = (funct7 << 25) | (rs2 << 20) | (rs1 << 15) | (0b000 << 12) | (rd << 7) | 0b0110011;
      return word >>> 0;
    }

    // Tipo I: imm[31:20] | rs1[19:15] | funct3[14:12] | rd[11:7] | opcode[6:0]
    if (op === "addi") {
      const rd = rvReg(args[0]);
      const rs1 = rvReg(args[1]);
      const imm = signedBits(parseNumber(args[2]), 12);
      const word = (imm << 20) | (rs1 << 15) | (0b000 << 12) | (rd << 7) | 0b0010011;
      return word >>> 0;
    }

    // Tipo B: imm[12|10:5] | rs2[24:20] | rs1[19:15] | funct3[14:12] | imm[4:1|11] | opcode[6:0]
    if (op === "beq" || op === "bne") {
      const rs1 = rvReg(args[0]);
      const rs2 = rvReg(args[1]);
      const target = args[2].trim();
      const targetPc = target in symTable ? symTable[target] : parseNumber(target);
      const offset = targetPc - pc;
      if (offset % 2 !== 0) throw new Error(`Offset de salto RISC-V no alineado: ${offset}`);
      const imm13 = signedBits(offset, 13);

      const bit12 = (imm13 >> 12) & 0x1;
      const bits10_5 = (imm13 >> 5) & 0x3f;
      const bits4_1 = (imm13 >> 1) & 0xf;
      const bit11 = (imm13 >> 11) & 0x1;
      const funct3 = op === "beq" ? 0b000 : 0b001;

      const word =
        (bit12 << 31) |
        (bits10_5 << 25) |
        (rs2 << 20) |
        (rs1 << 15) |
        (funct3 << 12) |
        (bits4_1 << 8) |
        (bit11 << 7) |
        0b1100011;
      return word >>> 0;
    }

    // Tipo J: jal rd, label  |  pseudo j label => jal x0, label
    if (op === "jal" || op === "j") {
      const rd = op === "j" ? 0 : rvReg(args[0]);
      const target = (op === "j" ? args[0] : args[1]).trim();
      const targetPc = target in symTable ? symTable[target] : parseNumber(target);
      const offset = targetPc - pc;
      const imm21 = signedBits(offset, 21);

      const bit20 = (imm21 >> 20) & 0x1;
      const bits10_1 = (imm21 >> 1) & 0x3ff;
      const bit11 = (imm21 >> 11) & 0x1;
      const bits19_12 = (imm21 >> 12) & 0xff;

      const word =
        (bit20 << 31) |
        (bits10_1 << 21) |
        (bit11 << 20) |
        (bits19_12 << 12) |
        (rd << 7) |
        0b1101111;
      return word >>> 0;
    }

    throw new Error(`Instrucción RISC-V no soportada en ensamblador: "${op}"`);
  }

  function encodeMips(op, args, pc, symTable) {
    // Tipo R: op[31:26](0) | rs[25:21] | rt[20:16] | rd[15:11] | shamt[10:6](0) | funct[5:0]
    if (op === "add" || op === "sub") {
      const rd = mipsReg(args[0]);
      const rs = mipsReg(args[1]);
      const rt = mipsReg(args[2]);
      const funct = op === "add" ? 0b100000 : 0b100010;
      const word = (rs << 21) | (rt << 16) | (rd << 11) | funct;
      return word >>> 0;
    }

    // Tipo I: opcode[31:26] | rs[25:21] | rt[20:16] | imm[15:0]
    if (op === "addi") {
      const rt = mipsReg(args[0]);
      const rs = mipsReg(args[1]);
      const imm = signedBits(parseNumber(args[2]), 16);
      const word = (0b001000 << 26) | (rs << 21) | (rt << 16) | imm;
      return word >>> 0;
    }

    if (op === "beq" || op === "bne") {
      const rs = mipsReg(args[0]);
      const rt = mipsReg(args[1]);
      const target = args[2].trim();
      const targetPc = target in symTable ? symTable[target] : parseNumber(target);
      // En MIPS el offset relativo es en palabras (PC + 4 + offset*4)
      const wordOffset = Math.trunc((targetPc - (pc + 4)) / 4);
      const imm = signedBits(wordOffset, 16);
      const opcode = op === "beq" ? 0b000100 : 0b000101;
      const word = (opcode << 26) | (rs << 21) | (rt << 16) | imm;
      return word >>> 0;
    }

    // Tipo J: opcode[31:26] | target[25:0] (dirección de palabra)
    if (op === "j") {
      const target = args[0].trim();
      const targetPc = target in symTable ? symTable[target] : parseNumber(target);
      const instrIndex = Math.trunc(targetPc / 4);
      const addr26 = unsignedBits(instrIndex, 26);
      const word = (0b000010 << 26) | addr26;
      return word >>> 0;
    }

    throw new Error(`Instrucción MIPS no soportada en ensamblador: "${op}"`);
  }

  function encodeArm(op, args, pc, symTable) {
    // Condición por defecto AL (Always = 0b1110)
    const cond = 0b1110;

    if (op === "mov") {
      const rd = armReg(args[0]);
      const operand = args[1].trim();
      if (operand.startsWith("#")) {
        // Data processing immediate: cond[31:28] | 001[27:25] | opcode[24:21](1101) | S[20](0) | Rn[19:16](0) | Rd[15:12] | rot[11:8](0) | imm8[7:0]
        const imm8 = unsignedBits(parseNumber(operand), 8);
        const word = (cond << 28) | (0b001 << 25) | (0b1101 << 21) | (rd << 12) | imm8;
        return word >>> 0;
      }
      // Data processing register: mov rd, rm
      const rm = armReg(operand);
      const word = (cond << 28) | (0b000 << 25) | (0b1101 << 21) | (rd << 12) | rm;
      return word >>> 0;
    }

    if (op === "add" || op === "sub") {
      const rd = armReg(args[0]);
      const rn = armReg(args[1]);
      const third = args[2].trim();
      const aluOp = op === "add" ? 0b0100 : 0b0010;

      if (third.startsWith("#")) {
        const imm8 = unsignedBits(parseNumber(third), 8);
        const word = (cond << 28) | (0b001 << 25) | (aluOp << 21) | (rn << 16) | (rd << 12) | imm8;
        return word >>> 0;
      }
      const rm = armReg(third);
      const word = (cond << 28) | (0b000 << 25) | (aluOp << 21) | (rn << 16) | (rd << 12) | rm;
      return word >>> 0;
    }

    // Branch: b / beq / bne -> cond[31:28] | 101[27:25] | L[24](0) | imm24[23:0]
    if (op === "b" || op === "beq" || op === "bne") {
      const bCond = op === "beq" ? 0b0000 : op === "bne" ? 0b0001 : 0b1110;
      const target = args[0].trim();
      const targetPc = target in symTable ? symTable[target] : parseNumber(target);
      // Prefetch ARM en modo A32 adelanta PC + 8 bytes
      const wordOffset = Math.trunc((targetPc - (pc + 8)) / 4);
      const imm24 = signedBits(wordOffset, 24);
      const word = (bCond << 28) | (0b101 << 25) | imm24;
      return word >>> 0;
    }

    throw new Error(`Instrucción ARM no soportada en ensamblador: "${op}"`);
  }

  // ---------- Ensamblador de dos pasadas ----------
  function parseLines(asmCode) {
    const rawLines = String(asmCode || "").split(/\r?\n/);
    const items = [];

    for (const raw of rawLines) {
      // Elimina comentarios de línea (# o @)
      const noComment = raw.replace(/[#@].*$/, "").trim();
      if (!noComment) continue;

      // Ignora directivas tipo .text, .globl, .global
      if (/^\.[a-zA-Z_]+/.test(noComment)) continue;

      // Soporta etiqueta seguida de instrucción en la misma línea (ej. "main: addi ...")
      let line = noComment;
      const labelMatch = line.match(/^([a-zA-Z_]\w*):\s*(.*)$/);
      if (labelMatch) {
        items.push({ kind: "label", name: labelMatch[1] });
        line = labelMatch[2].trim();
        if (!line) continue;
      }

      const parts = line.split(/\s+/);
      const op = parts[0].toLowerCase();
      const rest = line.slice(parts[0].length).trim();
      const args = rest ? rest.split(",").map((a) => a.trim()).filter(Boolean) : [];

      items.push({ kind: "instr", op, args, text: line });
    }

    return items;
  }

  function assembleTwoPass(asmCode, isa) {
    const items = parseLines(asmCode);
    const symTable = Object.create(null);

    // PASADA 1: construir tabla de símbolos con direcciones de byte (0x00, 0x04, ...)
    let pc = 0;
    for (const item of items) {
      if (item.kind === "label") {
        symTable[item.name] = pc;
      } else if (item.kind === "instr") {
        pc += 4;
      }
    }

    // PASADA 2: codificar instrucciones a 32 bits
    const rows = [];
    pc = 0;

    for (const item of items) {
      if (item.kind !== "instr") continue;

      let word32;
      if (isa === "mips") {
        word32 = encodeMips(item.op, item.args, pc, symTable);
      } else if (isa === "arm") {
        word32 = encodeArm(item.op, item.args, pc, symTable);
      } else {
        word32 = encodeRiscv(item.op, item.args, pc, symTable);
      }

      rows.push({
        addr: `0x${pc.toString(16).toUpperCase().padStart(2, "0")}`,
        bin: toBin32(word32),
        hex: toHex32(word32),
        inst: item.text
      });

      pc += 4;
    }

    return rows;
  }

  window.C2HDL.register("asmToBin", assembleTwoPass);
})();