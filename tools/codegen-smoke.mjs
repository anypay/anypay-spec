#!/usr/bin/env node
// Smoke tests for generated/ (issues 9 and 10): for each language, build a tiny
// program around the generated file that parses every event vector (envelope
// with CloudEvent, data with the class for its type), serializes both again and
// prints them. The round trip must give back the vector, ignoring null fields.
//
//   node tools/codegen-smoke.mjs                  every language whose toolchain is installed
//   node tools/codegen-smoke.mjs ts python        only these (missing toolchain fails)
//
// Toolchains: ts (npm typescript), python (python3 + mypy), go, rust (cargo),
// php, swift (swiftc), kotlin (kotlinc + curl for the Jackson jars), csharp
// (dotnet), cpp (g++ and nlohmann/json headers).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GEN = path.join(ROOT, "generated");
const index = JSON.parse(fs.readFileSync(path.join(GEN, "index.json"), "utf8"));
const CLASS = Object.fromEntries(index.types.map((t) => [t.type, t.class]));

const VECTOR_DIR = path.join(ROOT, "vectors", "events");
const SOURCES = [
  ...fs.readdirSync(VECTOR_DIR).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(VECTOR_DIR, f)),
  path.join(ROOT, "events", "examples", "envelope.example.json"),
];

// Forward compatibility: v1 schemas may gain optional fields, so every parser
// must accept a field it does not know. Each vector is also run with one added
// to the envelope and to data.
const FUTURE = "x_future_field";
const FUTURE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "anypay-smoke-future-"));
process.on("exit", () => fs.rmSync(FUTURE_DIR, { recursive: true, force: true }));
const VECTORS = [...SOURCES];
const ORIGINAL = new Map(SOURCES.map((f) => [f, f]));
for (const f of SOURCES) {
  const v = JSON.parse(fs.readFileSync(f, "utf8"));
  v[FUTURE] = "ignored";
  v.data[FUTURE] = { added: "later" };
  const p = path.join(FUTURE_DIR, `future-${path.basename(f)}`);
  fs.writeFileSync(p, JSON.stringify(v, null, 2));
  VECTORS.push(p);
  ORIGINAL.set(p, f);
}

const pascalToSnake = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z])([A-Z][a-z])/g, "$1_$2").toLowerCase();
const lowerFirst = (s) => s[0].toLowerCase() + s.slice(1);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
  }
  return r.stdout;
}

const has = (cmd, args = ["--version"]) => {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  return !r.error && r.status === 0;
};

// Each language returns stdout: one JSON line per vector,
// {"file": ..., "envelope": <reserialized envelope>, "data": <reserialized data>}.
const LANGS = {
  ts: {
    available: () => fs.existsSync(path.join(ROOT, "node_modules", "typescript", "bin", "tsc")),
    run(dir) {
      fs.copyFileSync(path.join(GEN, "ts", "events.ts"), path.join(dir, "events.ts"));
      const cases = Object.entries(CLASS).map(([t, c]) =>
        `    case ${JSON.stringify(t)}: return Convert.${lowerFirst(c)}ToJson(Convert.to${c}(json));`).join("\n");
      fs.writeFileSync(path.join(dir, "smoke.ts"), `import { Convert } from "./events";
import * as fs from "fs";
function data(type: string, json: string): string {
  switch (type) {
${cases}
    default: throw new Error("no class for " + type);
  }
}
for (const file of process.argv.slice(2)) {
  const text = fs.readFileSync(file, "utf8");
  const env = Convert.toCloudEvent(text);
  const d = data(env.type, JSON.stringify(env.data));
  console.log(JSON.stringify({ file, envelope: JSON.parse(Convert.cloudEventToJson(env)), data: JSON.parse(d) }));
}
`);
      fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({
        compilerOptions: {
          strict: true, target: "es2022", module: "commonjs", outDir: "out", types: ["node"],
          typeRoots: [path.join(ROOT, "node_modules", "@types")], skipLibCheck: true,
        },
        files: ["events.ts", "smoke.ts"],
      }));
      run(process.execPath, [path.join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", dir]);
      return run(process.execPath, [path.join(dir, "out", "smoke.js"), ...VECTORS]);
    },
  },

  python: {
    available: () => has("python3") && has("python3", ["-m", "mypy", "--version"]),
    run(dir) {
      fs.cpSync(path.join(GEN, "python"), dir, { recursive: true });
      // The generated module is meant to drop into the anypayx package; give it one here.
      fs.writeFileSync(path.join(dir, "anypayx", "__init__.py"), "");
      const cases = Object.entries(CLASS).map(([t, c]) => `    ${JSON.stringify(t)}: lambda d: ev.${pascalToSnake(c)}_to_dict(ev.${pascalToSnake(c)}_from_dict(d)),`).join("\n");
      fs.writeFileSync(path.join(dir, "smoke.py"), `import json
import sys
from typing import Any, Callable, Dict

import anypayx.events as ev

DATA: Dict[str, Callable[[Any], Any]] = {
${cases}
}

for file in sys.argv[1:]:
    with open(file, encoding="utf-8") as f:
        raw = json.load(f)
    env = ev.cloud_event_from_dict(raw)
    print(json.dumps({"file": file, "envelope": ev.cloud_event_to_dict(env), "data": DATA[env.type](env.data)}))
`);
      run("python3", ["-m", "mypy", "--no-incremental", "--cache-dir", path.join(dir, ".mypy"), "anypayx/events.py", "smoke.py"], { cwd: dir });
      return run("python3", ["smoke.py", ...VECTORS], { cwd: dir });
    },
  },

  go: {
    available: () => has("go", ["version"]),
    run(dir) {
      fs.mkdirSync(path.join(dir, "anypayevents"));
      fs.copyFileSync(path.join(GEN, "go", "events.go"), path.join(dir, "anypayevents", "events.go"));
      fs.writeFileSync(path.join(dir, "go.mod"), "module smoke\n\ngo 1.21\n");
      const cases = Object.entries(CLASS).map(([t, c]) => `	case ${JSON.stringify(t)}:
		v, err := anypayevents.Unmarshal${c}(raw)
		if err != nil {
			return nil, err
		}
		return v.Marshal()`).join("\n");
      fs.writeFileSync(path.join(dir, "main.go"), `package main

import (
	"encoding/json"
	"fmt"
	"os"

	"smoke/anypayevents"
)

func data(t string, raw []byte) ([]byte, error) {
	switch t {
${cases}
	}
	return nil, fmt.Errorf("no class for %s", t)
}

func main() {
	for _, file := range os.Args[1:] {
		b, err := os.ReadFile(file)
		if err != nil {
			panic(err)
		}
		env, err := anypayevents.UnmarshalCloudEvent(b)
		if err != nil {
			panic(fmt.Errorf("%s: %w", file, err))
		}
		rawData, err := json.Marshal(env.Data)
		if err != nil {
			panic(err)
		}
		d, err := data(env.Type, rawData)
		if err != nil {
			panic(fmt.Errorf("%s: %w", file, err))
		}
		e, err := env.Marshal()
		if err != nil {
			panic(err)
		}
		out, _ := json.Marshal(map[string]json.RawMessage{"file": json.RawMessage(fmt.Sprintf("%q", file)), "envelope": e, "data": d})
		fmt.Println(string(out))
	}
}
`);
      run("go", ["vet", "./..."], { cwd: dir });
      return run("go", ["run", ".", ...VECTORS], { cwd: dir });
    },
  },

  rust: {
    available: () => has("cargo"),
    run(dir) {
      fs.mkdirSync(path.join(dir, "src"));
      fs.copyFileSync(path.join(GEN, "rust", "events.rs"), path.join(dir, "src", "events.rs"));
      fs.writeFileSync(path.join(dir, "Cargo.toml"), `[package]
name = "smoke"
version = "0.0.0"
edition = "2021"

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
`);
      const cases = Object.entries(CLASS).map(([t, c]) =>
        `        ${JSON.stringify(t)} => serde_json::to_value(serde_json::from_value::<events::${c}>(d)?)?,`).join("\n");
      fs.writeFileSync(path.join(dir, "src", "main.rs"), `#![deny(warnings)]
#[allow(dead_code)]
mod events;

fn data(t: &str, d: serde_json::Value) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    Ok(match t {
${cases}
        _ => return Err(format!("no class for {}", t).into()),
    })
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for file in std::env::args().skip(1) {
        let text = std::fs::read_to_string(&file)?;
        let env: events::CloudEvent = serde_json::from_str(&text)?;
        let d = serde_json::to_value(&env.data)?;
        let out = serde_json::json!({"file": file, "envelope": serde_json::to_value(&env)?, "data": data(&env.cloud_event_type, d)?});
        println!("{}", out);
    }
    Ok(())
}
`);
      run("cargo", ["build", "--quiet"], { cwd: dir });
      return run(path.join(dir, "target", "debug", "smoke"), VECTORS);
    },
  },

  php: {
    available: () => has("php"),
    run(dir) {
      const src = path.join(GEN, "php", "Events.php");
      run("php", ["-l", src]);
      const cases = Object.entries(CLASS).map(([t, c]) => `        case ${JSON.stringify(t)}: return E\\${c}::from($d)->to();`).join("\n");
      fs.writeFileSync(path.join(dir, "smoke.php"), `<?php
error_reporting(E_ALL);
set_error_handler(function ($no, $str, $file, $line) { throw new ErrorException($str, 0, $no, $file, $line); });
require ${JSON.stringify(src)};
use Anypay\\Client\\Events as E;

function data(string $t, stdClass $d): stdClass {
    switch ($t) {
${cases}
    }
    throw new Exception("no class for " . $t);
}

foreach (array_slice($argv, 1) as $file) {
    $raw = json_decode(file_get_contents($file));
    $env = E\\CloudEvent::from($raw);
    echo json_encode(["file" => $file, "envelope" => $env->to(), "data" => data($env->getType(), $env->getData())], JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION), "\\n";
}
`);
      return run("php", [path.join(dir, "smoke.php"), ...VECTORS]);
    },
  },

  swift: {
    available: () => has("swiftc"),
    run(dir) {
      fs.copyFileSync(path.join(GEN, "swift", "Events.swift"), path.join(dir, "Events.swift"));
      const cases = Object.entries(CLASS).map(([t, c]) => `    case ${JSON.stringify(t)}: return try ${c}(data: d).jsonData()`).join("\n");
      fs.writeFileSync(path.join(dir, "main.swift"), `import Foundation

func data(_ t: String, _ d: Data) throws -> Data {
    switch t {
${cases}
    default: throw NSError(domain: "smoke", code: 1, userInfo: [NSLocalizedDescriptionKey: "no class for \\(t)"])
    }
}

for file in CommandLine.arguments.dropFirst() {
    let raw = try Data(contentsOf: URL(fileURLWithPath: file))
    let env = try CloudEvent(data: raw)
    let obj = try JSONSerialization.jsonObject(with: raw) as! [String: Any]
    let d = try JSONSerialization.data(withJSONObject: obj["data"]!)
    let out: [String: Any] = [
        "file": file,
        "envelope": try JSONSerialization.jsonObject(with: try env.jsonData()),
        "data": try JSONSerialization.jsonObject(with: try data(env.type, d)),
    ]
    print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
}
`);
      run("swiftc", ["-O", "-o", path.join(dir, "smoke"), path.join(dir, "Events.swift"), path.join(dir, "main.swift")]);
      return run(path.join(dir, "smoke"), VECTORS);
    },
  },

  kotlin: {
    available: () => has("kotlinc", ["-version"]) && has("curl"),
    run(dir) {
      const jars = {
        "jackson-core": "com/fasterxml/jackson/core/jackson-core/2.17.2/jackson-core-2.17.2.jar",
        "jackson-databind": "com/fasterxml/jackson/core/jackson-databind/2.17.2/jackson-databind-2.17.2.jar",
        "jackson-annotations": "com/fasterxml/jackson/core/jackson-annotations/2.17.2/jackson-annotations-2.17.2.jar",
        "jackson-module-kotlin": "com/fasterxml/jackson/module/jackson-module-kotlin/2.17.2/jackson-module-kotlin-2.17.2.jar",
      };
      const cp = [];
      // Maven Central rate-limits (429) shared CI runners, so jars are kept in
      // SMOKE_JAR_CACHE (cached between CI runs) and fetched with exponential
      // backoff from two mirrors of Central only when missing.
      const cacheDir = process.env.SMOKE_JAR_CACHE || path.join(dir, "jars");
      fs.mkdirSync(cacheDir, { recursive: true });
      for (const [name, p] of Object.entries(jars)) {
        const f = path.join(cacheDir, path.basename(p));
        if (!fs.existsSync(f)) {
          const tmp = `${f}.part`;
          let fetched = false;
          for (const mirror of ["https://repo1.maven.org/maven2", "https://repo.maven.apache.org/maven2"]) {
            const r = spawnSync("curl", ["-fsSL", "--retry", "6", "--retry-all-errors", "-o", tmp, `${mirror}/${p}`]);
            if (r.status === 0) { fetched = true; break; }
          }
          if (!fetched) throw new Error(`could not download ${name} from Maven Central`);
          fs.renameSync(tmp, f);
        }
        cp.push(f);
      }
      fs.copyFileSync(path.join(GEN, "kotlin", "Events.kt"), path.join(dir, "Events.kt"));
      const cases = Object.entries(CLASS).map(([t, c]) => `    ${JSON.stringify(t)} -> ${c}.fromJson(d).toJson()`).join("\n");
      fs.writeFileSync(path.join(dir, "Smoke.kt"), `import com.anypayx.anypay.events.*
import com.fasterxml.jackson.databind.ObjectMapper
import java.io.File

fun data(t: String, d: String): String = when (t) {
${cases}
    else -> throw IllegalArgumentException("no class for $t")
}

fun main(args: Array<String>) {
    val m = ObjectMapper()
    for (file in args) {
        val text = File(file).readText()
        val env = CloudEvent.fromJson(text)
        val d = m.writeValueAsString(m.readTree(text).get("data"))
        val out = m.createObjectNode()
        out.put("file", file)
        out.set<com.fasterxml.jackson.databind.JsonNode>("envelope", m.readTree(env.toJson()))
        out.set<com.fasterxml.jackson.databind.JsonNode>("data", m.readTree(data(env.type, d)))
        println(m.writeValueAsString(out))
    }
}
`);
      const jar = path.join(dir, "smoke.jar");
      const classpath = cp.join(path.delimiter);
      run("kotlinc", ["-cp", classpath, "-include-runtime", "-d", jar, path.join(dir, "Events.kt"), path.join(dir, "Smoke.kt")]);
      return run("java", ["-cp", [jar, ...cp].join(path.delimiter), "SmokeKt", ...VECTORS]);
    },
  },

  csharp: {
    available: () => has("dotnet"),
    run(dir) {
      fs.copyFileSync(path.join(GEN, "csharp", "Events.cs"), path.join(dir, "Events.cs"));
      fs.writeFileSync(path.join(dir, "smoke.csproj"), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net${process.env.SMOKE_DOTNET_TFM || dotnetMajor()}.0</TargetFramework>
    <Nullable>enable</Nullable>
    <TreatWarningsAsErrors>false</TreatWarningsAsErrors>
  </PropertyGroup>
</Project>
`);
      const cases = Object.entries(CLASS).map(([t, c]) => `            case ${JSON.stringify(t)}: return ${c}.FromJson(d).ToJson();`).join("\n");
      fs.writeFileSync(path.join(dir, "Program.cs"), `using System;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using Anypay.Events;

static class Smoke
{
    static string Data(string t, string d)
    {
        switch (t)
        {
${cases}
        }
        throw new Exception("no class for " + t);
    }

    static void Main(string[] args)
    {
        foreach (var file in args)
        {
            var text = File.ReadAllText(file);
            var env = CloudEvent.FromJson(text);
            var d = JsonNode.Parse(text)!["data"]!.ToJsonString();
            var o = new JsonObject
            {
                ["file"] = file,
                ["envelope"] = JsonNode.Parse(env.ToJson()),
                ["data"] = JsonNode.Parse(Data(env.Type, d)),
            };
            Console.WriteLine(o.ToJsonString());
        }
    }
}
`);
      run("dotnet", ["build", "--nologo", "-v", "q", "-o", path.join(dir, "out")], { cwd: dir, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: "1", DOTNET_NOLOGO: "1" } });
      return run("dotnet", [path.join(dir, "out", "smoke.dll"), ...VECTORS]);
    },
  },

  cpp: {
    available: () => has("g++") && fs.existsSync("/usr/include/nlohmann/json.hpp"),
    run(dir) {
      const cases = Object.entries(CLASS).map(([t, c]) =>
        `    if (t == ${JSON.stringify(t)}) return json(d.get<anypay::events::${c}>());`).join("\n");
      fs.writeFileSync(path.join(dir, "smoke.cpp"), `#include ${JSON.stringify(path.join(GEN, "cpp", "anypay_events.hpp"))}
#include <fstream>
#include <iostream>

using nlohmann::json;

static json data(const std::string & t, const json & d) {
${cases}
    throw std::runtime_error("no class for " + t);
}

int main(int argc, char ** argv) {
    for (int i = 1; i < argc; i++) {
        std::ifstream f(argv[i]);
        json raw = json::parse(f);
        auto env = raw.get<anypay::events::CloudEvent>();
        json out = {{"file", argv[i]}, {"envelope", json(env)}, {"data", data(env.get_type(), raw.at("data"))}};
        std::cout << out.dump() << "\\n";
    }
    return 0;
}
`);
      run("g++", ["-std=c++17", "-Wall", "-Werror", "-o", path.join(dir, "smoke"), path.join(dir, "smoke.cpp")]);
      return run(path.join(dir, "smoke"), VECTORS);
    },
  },
};

function dotnetMajor() {
  const v = execFileSync("dotnet", ["--version"], { encoding: "utf8" }).trim();
  return v.split(".")[0];
}

/**
 * Drops null fields so optional-but-absent and explicit null compare equal, and
 * the added future field, which a parser may keep or drop.
 */
function dropNulls(v) {
  if (Array.isArray(v)) return v.map(dropNulls);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== null && k !== FUTURE)
      .map(([k, x]) => [k, dropNulls(x)]));
  }
  return v;
}

function check(lang, stdout) {
  const lines = stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(lines.length, VECTORS.length, `${lang}: expected one line per vector`);
  for (const [i, line] of lines.entries()) {
    const want = JSON.parse(fs.readFileSync(ORIGINAL.get(VECTORS[i]), "utf8"));
    const name = path.relative(ROOT, ORIGINAL.get(VECTORS[i])) + (VECTORS[i] === ORIGINAL.get(VECTORS[i]) ? "" : " (with an unknown field)");
    assert.deepEqual(dropNulls(line.data), dropNulls(want.data), `${lang}: ${name}: data round trip differs`);
    const { data: _wd, ...wantEnv } = want;
    const { data: _gd, ...gotEnv } = line.envelope;
    assert.deepEqual(dropNulls(gotEnv), dropNulls(wantEnv), `${lang}: ${name}: envelope round trip differs`);
  }
}

function main() {
  const asked = process.argv.slice(2);
  for (const l of asked) if (!LANGS[l]) throw new Error(`unknown language ${l}; known: ${Object.keys(LANGS).join(", ")}`);
  const langs = asked.length ? asked : Object.keys(LANGS);
  let failed = 0;
  for (const lang of langs) {
    if (!LANGS[lang].available()) {
      if (asked.length) {
        console.error(`FAIL ${lang}: toolchain not installed`);
        failed++;
      } else {
        console.log(`skip ${lang}: toolchain not installed`);
      }
      continue;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `anypay-smoke-${lang}-`));
    try {
      check(lang, LANGS[lang].run(dir));
      console.log(`ok   ${lang}: ${SOURCES.length} vectors parsed and round-tripped, with and without an unknown field`);
    } catch (e) {
      failed++;
      console.error(`FAIL ${lang}: ${e.message}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  if (failed) process.exit(1);
}

main();
