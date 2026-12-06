"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import * as z from "zod";

import { Button } from "@workspace/ui/components/button";
import { FieldError } from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@workspace/ui/components/form";
import { NewPasswordField } from "@/components/auth/new-password-field";
import { PasswordInput } from "@/components/auth/password-input";
import {
  accountWords,
  passwordLengthProblem,
  passwordRejection,
} from "@/lib/services/auth/password-policy";
import { authQueryKeys, register } from "@/lib/services/auth/queries";
import { useQueryClient } from "@tanstack/react-query";

const registerSchema = z
  .object({
    name: z.string().min(2, "Name must be at least 2 characters"),
    email: z.email("Invalid email address"),
    password: z.string().superRefine((password, context) => {
      const problem = passwordLengthProblem(password);

      if (problem !== null)
        context.addIssue({ code: "custom", message: problem });
    }),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

type RegisterFormValues = z.infer<typeof registerSchema>;

/** The API's refusal of the password that was submitted. */
type Rejection = { value: string; message: string };

/** The submit flow's state and side effects (session cache seed, redirect,
 *  error mapping) — kept out of `RegisterForm` so it composes only markup. */
function useRegisterSubmit(
  form: ReturnType<typeof useForm<RegisterFormValues>>,
) {
  const [isLoading, setIsLoading] = useState(false);
  const [rejection, setRejection] = useState<Rejection>();
  const router = useRouter();
  const queryClient = useQueryClient();

  async function onSubmit(data: RegisterFormValues) {
    setIsLoading(true);

    try {
      const result = await register({
        name: data.name,
        email: data.email,
        password: data.password,
      });

      // Seed the cache from the authoritative register response; no invalidate
      // (useMe is staleTime:0 + refetchOnMount:'always', so "/" refetches on mount).
      queryClient.setQueryData(authQueryKeys.me, result.user);
      router.push("/");
    } catch (error) {
      const message = passwordRejection(error);

      if (message === null) {
        form.setError("root", { message: "Registration failed" });
      } else {
        setRejection({ message, value: data.password });
      }
    } finally {
      setIsLoading(false);
    }
  }

  return { isLoading, onSubmit, rejection };
}

type RegisterControl = ReturnType<
  typeof useForm<RegisterFormValues>
>["control"];

function NameField({ control }: { control: RegisterControl }) {
  return (
    <FormField
      control={control}
      name="name"
      render={({ field }) => (
        <FormItem>
          <FormLabel>Name</FormLabel>
          <FormControl>
            <Input autoComplete="name" placeholder="Your name" {...field} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function EmailField({ control }: { control: RegisterControl }) {
  return (
    <FormField
      control={control}
      name="email"
      render={({ field }) => (
        <FormItem>
          <FormLabel>Email</FormLabel>
          <FormControl>
            <Input
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              {...field}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function PasswordField({
  control,
  rejection,
}: {
  control: RegisterControl;
  rejection: Rejection | undefined;
}) {
  const [email, name] = useWatch({ control, name: ["email", "name"] });

  return (
    <FormField
      control={control}
      name="password"
      render={({ field }) => (
        <FormItem>
          <FormLabel>Password</FormLabel>
          <FormControl>
            <NewPasswordField
              autoComplete="new-password"
              accountWords={accountWords(email, name)}
              error={<FormMessage />}
              rejection={rejection}
              {...field}
            />
          </FormControl>
        </FormItem>
      )}
    />
  );
}

function ConfirmPasswordField({ control }: { control: RegisterControl }) {
  return (
    <FormField
      control={control}
      name="confirmPassword"
      render={({ field }) => (
        <FormItem>
          <FormLabel>Confirm password</FormLabel>
          <FormControl>
            <PasswordInput autoComplete="new-password" {...field} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** The form; the page around it gives the heading (see `AuthPage`). */
function RegisterFormFields({
  form,
  isLoading,
  onSubmit,
  rejection,
}: {
  form: ReturnType<typeof useForm<RegisterFormValues>>;
  isLoading: boolean;
  rejection: Rejection | undefined;
  onSubmit: (data: RegisterFormValues) => void;
}) {
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <NameField control={form.control} />
        <EmailField control={form.control} />
        <PasswordField control={form.control} rejection={rejection} />
        <ConfirmPasswordField control={form.control} />
        {form.formState.errors.root && (
          <FieldError>{form.formState.errors.root.message}</FieldError>
        )}
        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading ? "Creating account..." : "Create account"}
        </Button>
      </form>
    </Form>
  );
}

export function RegisterForm() {
  const form = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
    },
  });

  const { isLoading, onSubmit, rejection } = useRegisterSubmit(form);

  return (
    <RegisterFormFields
      form={form}
      isLoading={isLoading}
      onSubmit={onSubmit}
      rejection={rejection}
    />
  );
}
