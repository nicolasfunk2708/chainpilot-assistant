type Issue = { path: string[]; message: string }
type SafeParseSuccess<T> = { success: true; data: T }
type SafeParseFailure = { success: false; error: { issues: Issue[] } }
type SafeParseResult<T> = SafeParseSuccess<T> | SafeParseFailure

interface Schema<T> {
  safeParse(value: unknown): SafeParseResult<T>
  optional(): Schema<T | undefined>
}

class StringSchema implements Schema<string> {
  private minLength: number | null = null

  min(length: number) {
    this.minLength = length
    return this
  }

  optional(): Schema<string | undefined> {
    return new OptionalSchema(this)
  }

  safeParse(value: unknown): SafeParseResult<string> {
    const issues: Issue[] = []
    if (typeof value !== 'string') {
      issues.push({ path: [], message: 'Expected string' })
    } else if (this.minLength != null && value.length < this.minLength) {
      issues.push({ path: [], message: `Must be at least ${this.minLength} characters` })
    }
    if (issues.length) return { success: false, error: { issues } }
    return { success: true, data: value as string }
  }
}

class NumberSchema implements Schema<number> {
  private minValue: number | null = null
  private maxValue: number | null = null
  private positiveOnly = false
  private finiteOnly = false

  min(value: number) {
    this.minValue = value
    return this
  }

  max(value: number) {
    this.maxValue = value
    return this
  }

  finite() {
    this.finiteOnly = true
    return this
  }

  positive() {
    this.positiveOnly = true
    return this.min(0)
  }

  optional(): Schema<number | undefined> {
    return new OptionalSchema(this)
  }

  safeParse(value: unknown): SafeParseResult<number> {
    const issues: Issue[] = []
    if (typeof value !== 'number' || Number.isNaN(value)) {
      issues.push({ path: [], message: 'Expected number' })
    } else {
      if (this.finiteOnly && !Number.isFinite(value)) {
        issues.push({ path: [], message: 'Must be finite' })
      }
      if (this.positiveOnly && value <= 0) {
        issues.push({ path: [], message: 'Must be greater than 0' })
      }
      if (this.minValue != null && value < this.minValue) {
        issues.push({ path: [], message: `Must be greater than or equal to ${this.minValue}` })
      }
      if (this.maxValue != null && value > this.maxValue) {
        issues.push({ path: [], message: `Must be less than or equal to ${this.maxValue}` })
      }
    }
    if (issues.length) return { success: false, error: { issues } }
    return { success: true, data: value as number }
  }
}

class ArraySchema<T> implements Schema<T[]> {
  constructor(private readonly elementSchema: Schema<T>) {}

  optional(): Schema<T[] | undefined> {
    return new OptionalSchema(this)
  }

  safeParse(value: unknown): SafeParseResult<T[]> {
    if (!Array.isArray(value)) {
      return { success: false, error: { issues: [{ path: [], message: 'Expected array' }] } }
    }
    const issues: Issue[] = []
    const parsed: T[] = []
    value.forEach((item, index) => {
      const result = this.elementSchema.safeParse(item)
      if (!result.success) {
        result.error.issues.forEach((issue) => issues.push({ path: [String(index), ...issue.path], message: issue.message }))
      } else {
        parsed.push(result.data)
      }
    })
    if (issues.length) return { success: false, error: { issues } }
    return { success: true, data: parsed }
  }
}

class OptionalSchema<T> implements Schema<T | undefined> {
  constructor(private readonly inner: Schema<T>) {}

  optional(): Schema<T | undefined> {
    return this
  }

  safeParse(value: unknown): SafeParseResult<T | undefined> {
    if (value === undefined || value === null) {
      return { success: true, data: undefined }
    }
    return this.inner.safeParse(value)
  }
}

class ObjectSchema<T extends Record<string, any>> implements Schema<T> {
  constructor(private readonly shape: { [K in keyof T]: Schema<T[K]> }) {}

  optional(): Schema<T | undefined> {
    return new OptionalSchema(this)
  }

  safeParse(value: unknown): SafeParseResult<T> {
    if (!value || typeof value !== 'object') {
      return { success: false, error: { issues: [{ path: [], message: 'Expected object' }] } }
    }
    const issues: Issue[] = []
    const output: Record<string, any> = {}
    for (const key of Object.keys(this.shape) as (keyof T)[]) {
      const schema = this.shape[key]
      const result = schema.safeParse((value as Record<string, unknown>)[key as string])
      if (!result.success) {
        result.error.issues.forEach((issue) => issues.push({ path: [key as string, ...issue.path], message: issue.message }))
      } else if (result.data !== undefined) {
        output[key as string] = result.data
      }
    }
    if (issues.length) return { success: false, error: { issues } }
    return { success: true, data: output as T }
  }
}

class EnumSchema<T extends string> implements Schema<T> {
  constructor(private readonly values: readonly T[]) {}

  optional(): Schema<T | undefined> {
    return new OptionalSchema(this)
  }

  safeParse(value: unknown): SafeParseResult<T> {
    if (typeof value !== 'string' || !this.values.includes(value as T)) {
      return { success: false, error: { issues: [{ path: [], message: `Expected one of ${this.values.join(', ')}` }] } }
    }
    return { success: true, data: value as T }
  }
}

class PreprocessSchema<T> implements Schema<T> {
  constructor(private readonly transform: (value: unknown) => unknown, private readonly inner: Schema<T>) {}

  min(value: number) {
    if (typeof (this.inner as any).min === 'function') {
      ;(this.inner as any).min(value)
    }
    return this
  }

  max(value: number) {
    if (typeof (this.inner as any).max === 'function') {
      ;(this.inner as any).max(value)
    }
    return this
  }

  finite() {
    if (typeof (this.inner as any).finite === 'function') {
      ;(this.inner as any).finite()
    }
    return this
  }

  optional(): Schema<T | undefined> {
    return new OptionalSchema(this)
  }

  safeParse(value: unknown): SafeParseResult<T> {
    return this.inner.safeParse(this.transform(value))
  }
}

export const z = {
  string() {
    return new StringSchema()
  },
  number() {
    return new NumberSchema()
  },
  array<T>(schema: Schema<T>) {
    return new ArraySchema(schema)
  },
  object<T extends Record<string, Schema<any>>>(shape: T) {
    return new ObjectSchema(
      shape as any,
    ) as unknown as ObjectSchema<{ [K in keyof T]: T[K] extends Schema<infer U> ? U : never }>
  },
  enum<T extends string>(values: readonly T[]) {
    return new EnumSchema(values)
  },
  preprocess<T>(transform: (value: unknown) => unknown, schema: Schema<T>) {
    return new PreprocessSchema(transform, schema)
  },
}
