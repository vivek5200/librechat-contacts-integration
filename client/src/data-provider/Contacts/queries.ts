import {
  useQuery,
  useMutation,
  useQueryClient,
  useInfiniteQuery,
} from '@tanstack/react-query';
import type {
  UseQueryOptions,
  UseMutationOptions,
  UseInfiniteQueryOptions,
} from '@tanstack/react-query';
import {
  QueryKeys,
  MutationKeys,
} from 'librechat-data-provider';
import type {
  TContact,
  ContactListParams,
  ContactListResponse,
  ContactImportResponse,
} from 'librechat-data-provider';
import { dataService } from 'librechat-data-provider';

export const useGetContactsQuery = (
  params?: ContactListParams,
  config?: UseQueryOptions<ContactListResponse>,
) => {
  return useQuery<ContactListResponse>({
    queryKey: [QueryKeys.contacts, params],
    queryFn: () => dataService.getContacts(params),
    ...config,
  });
};

export const useGetContactsInfiniteQuery = (
  params?: ContactListParams,
  config?: UseInfiniteQueryOptions<ContactListResponse, Error>,
) => {
  return useInfiniteQuery<ContactListResponse, Error>({
    queryKey: [QueryKeys.contacts, 'infinite', params],
    queryFn: ({ pageParam = undefined }) =>
      dataService.getContacts({ ...params, cursor: pageParam as string | undefined }),
    getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
    initialPageParam: undefined,
    ...config,
  });
};

export const useGetContactByIdQuery = (
  id: string,
  config?: UseQueryOptions<TContact>,
) => {
  return useQuery<TContact>({
    queryKey: [QueryKeys.contact, id],
    queryFn: () => dataService.getContactById(id),
    ...config,
  });
};

export const useSearchContactsQuery = (
  q: string,
  config?: UseQueryOptions<TContact[]>,
) => {
  return useQuery<TContact[]>({
    queryKey: [QueryKeys.contactsSearch, q],
    queryFn: () => dataService.searchContacts(q),
    enabled: !!q,
    ...config,
  });
};

export const useCreateContactMutation = (
  options?: UseMutationOptions<TContact, Error, Partial<TContact>>,
) => {
  const queryClient = useQueryClient();
  const { onSuccess, onError, onMutate, onSettled, ...restOptions } = options ?? {};
  return useMutation({
    mutationKey: [MutationKeys.createContact],
    mutationFn: (data: Partial<TContact>) => dataService.createContact(data),
    onSuccess: (data, variables, context) => {
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contacts] });
      onSuccess?.(data, variables, context);
    },
    onError,
    onMutate,
    onSettled,
    ...restOptions,
  });
};

export const useUpdateContactMutation = (
  options?: UseMutationOptions<TContact, Error, { id: string; data: Partial<TContact> }>,
) => {
  const queryClient = useQueryClient();
  const { onSuccess, onError, onMutate, onSettled, ...restOptions } = options ?? {};
  return useMutation({
    mutationKey: [MutationKeys.updateContact],
    mutationFn: ({ id, data }) => dataService.updateContact({ id, data }),
    onSuccess: (data, variables, context) => {
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contacts] });
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contact, variables.id] });
      onSuccess?.(data, variables, context);
    },
    onError,
    onMutate,
    onSettled,
    ...restOptions,
  });
};

export const useDeleteContactMutation = (
  options?: UseMutationOptions<{ ok: boolean }, Error, string>,
) => {
  const queryClient = useQueryClient();
  const { onSuccess, onError, onMutate, onSettled, ...restOptions } = options ?? {};
  return useMutation({
    mutationKey: [MutationKeys.deleteContact],
    mutationFn: (id: string) => dataService.deleteContact(id),
    onSuccess: (data, variables, context) => {
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contacts] });
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contact, variables] });
      onSuccess?.(data, variables, context);
    },
    onError,
    onMutate,
    onSettled,
    ...restOptions,
  });
};

export const useImportContactsMutation = (
  options?: UseMutationOptions<ContactImportResponse, Error, FormData>,
) => {
  const queryClient = useQueryClient();
  const { onSuccess, onError, onMutate, onSettled, ...restOptions } = options ?? {};
  return useMutation({
    mutationKey: [MutationKeys.importContacts],
    mutationFn: (data: FormData) => dataService.importContacts(data),
    onSuccess: (data, variables, context) => {
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contacts] });
      onSuccess?.(data, variables, context);
    },
    onError,
    onMutate,
    onSettled,
    ...restOptions,
  });
};

export const useBulkDeleteContactsMutation = (
  options?: UseMutationOptions<{ success: boolean; count: number }, Error, string[]>,
) => {
  const queryClient = useQueryClient();
  const { onSuccess, onError, onMutate, onSettled, ...restOptions } = options ?? {};
  return useMutation({
    mutationKey: [MutationKeys.bulkDeleteContacts],
    mutationFn: (ids: string[]) => dataService.bulkDeleteContacts(ids),
    onSuccess: (data, variables, context) => {
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contacts] });
      onSuccess?.(data, variables, context);
    },
    onError,
    onMutate,
    onSettled,
    ...restOptions,
  });
};

export const useDeleteAllContactsMutation = (
  options?: UseMutationOptions<{ success: boolean; count: number }, Error, void>,
) => {
  const queryClient = useQueryClient();
  const { onSuccess, onError, onMutate, onSettled, ...restOptions } = options ?? {};
  return useMutation({
    mutationKey: [MutationKeys.deleteAllContacts],
    mutationFn: () => dataService.deleteAllContacts(),
    onSuccess: (data, variables, context) => {
      queryClient.invalidateQueries({ queryKey: [QueryKeys.contacts] });
      onSuccess?.(data, variables, context);
    },
    onError,
    onMutate,
    onSettled,
    ...restOptions,
  });
};
