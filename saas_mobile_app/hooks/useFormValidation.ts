import { useState, useCallback } from 'react';

export type ValidationRule<T> = (value: any, formValues: T) => string | null | undefined;

export type ValidationRules<T> = {
  [K in keyof T]?: ValidationRule<T>[];
};

export type FormErrors<T> = {
  [K in keyof T]?: string | null;
};

// Common validation rule factories
export const Validators = {
  required: (fieldName = 'This field'): ValidationRule<any> => (val) => {
    if (val === undefined || val === null || val === '') return `${fieldName} is required`;
    if (typeof val === 'string' && !val.trim()) return `${fieldName} is required`;
    if (Array.isArray(val) && val.length === 0) return `${fieldName} cannot be empty`;
    return null;
  },

  email: (message = 'Enter a valid email address'): ValidationRule<any> => (val) => {
    if (!val) return null; // Let required validator handle empty if needed
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(String(val).trim()) ? null : message;
  },

  phone: (message = 'Enter a valid 10-digit mobile number'): ValidationRule<any> => (val) => {
    if (!val) return null;
    const clean = String(val).replace(/\D/g, '');
    return clean.length >= 10 ? null : message;
  },

  minLength: (min: number, fieldName = 'Field'): ValidationRule<any> => (val) => {
    if (!val) return null;
    return String(val).trim().length >= min ? null : `${fieldName} must be at least ${min} characters`;
  },

  numeric: (message = 'Enter a valid positive number'): ValidationRule<any> => (val) => {
    if (val === undefined || val === null || val === '') return null;
    const num = Number(val);
    return !isNaN(num) && num > 0 ? null : message;
  },
};

export function useFormValidation<T extends Record<string, any>>(
  initialValues: T,
  rules: ValidationRules<T>
) {
  const [values, setValues] = useState<T>(initialValues);
  const [errors, setErrors] = useState<FormErrors<T>>({});
  const [touched, setTouched] = useState<Partial<Record<keyof T, boolean>>>({});

  const setValue = useCallback((field: keyof T, val: any) => {
    setValues((prev) => ({ ...prev, [field]: val }));
    // Clear error for field when user modifies it
    setErrors((prev) => ({ ...prev, [field]: null }));
  }, []);

  const setFieldTouched = useCallback((field: keyof T) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  }, []);

  const validateField = useCallback(
    (field: keyof T, val?: any, allValues?: T): string | null => {
      const fieldRules = rules[field];
      if (!fieldRules || fieldRules.length === 0) return null;

      const valueToTest = val !== undefined ? val : values[field];
      const formToTest = allValues || values;

      for (const rule of fieldRules) {
        const error = rule(valueToTest, formToTest);
        if (error) return error;
      }
      return null;
    },
    [rules, values]
  );

  const validateAll = useCallback(
    (customValues?: T): boolean => {
      const vals = customValues || values;
      const nextErrors: FormErrors<T> = {};
      let isValid = true;

      for (const field of Object.keys(rules) as (keyof T)[]) {
        const err = validateField(field, vals[field], vals);
        if (err) {
          nextErrors[field] = err;
          isValid = false;
        }
      }

      setErrors(nextErrors);
      return isValid;
    },
    [rules, values, validateField]
  );

  const resetForm = useCallback(() => {
    setValues(initialValues);
    setErrors({});
    setTouched({});
  }, [initialValues]);

  return {
    values,
    setValues,
    setValue,
    errors,
    setErrors,
    touched,
    setFieldTouched,
    validateField,
    validateAll,
    resetForm,
  };
}
